const GraphStore = require('../graph-store');
const { EntityAlignmentEngine } = require('../entity-alignment');
const { ExtractionPipeline } = require('../extraction-pipeline');
const { GraphVersion, AuditLog } = require('../core/data-models');
const { v4: uuidv4 } = require('uuid');

class QueryOrchestrator {
  constructor(graphStore) {
    this.graphStore = graphStore;
    this.alignmentEngine = new EntityAlignmentEngine(graphStore);
    this.extractionPipeline = new ExtractionPipeline();
    this.queryParsers = [];
    this.answerGenerators = [];
  }

  registerQueryParser(parser) {
    this.queryParsers.push(parser);
  }

  registerAnswerGenerator(generator) {
    this.answerGenerators.push(generator);
  }

  async processNaturalLanguageQuery(query, options = {}) {
    const startTime = Date.now();

    const parsedQuery = await this._parseQuery(query, options);

    const subgraph = await this._retrieveSubgraph(parsedQuery, options);

    const answer = await this._generateAnswer(query, parsedQuery, subgraph, options);

    const evidence = await this._collectEvidence(subgraph, answer, options);

    return {
      query,
      parsedQuery,
      answer,
      subgraph,
      evidence,
      processingTime: Date.now() - startTime,
      confidence: answer.confidence || 0.5
    };
  }

  async _parseQuery(query, options) {
    let bestParse = null;
    let bestScore = 0;

    for (const parser of this.queryParsers) {
      try {
        const result = await parser.parse(query, options);
        if (result && result.confidence > bestScore) {
          bestScore = result.confidence;
          bestParse = result;
        }
      } catch (e) {
          console.error(`Parser ${parser.name} error:`, e);
      }
    }

    if (!bestParse) {
      bestParse = this._fallbackParse(query);
    }

    return bestParse;
  }

  _fallbackParse(query) {
    const keywords = query.match(/[\u4e00-\u9fa5A-Za-z0-9]+/g) || [];

    return {
      type: 'keyword_search',
      keywords,
      queryType: 'exploration',
      entities: [],
      relations: [],
      filters: [],
      confidence: 0.3
    };
  }

  async _retrieveSubgraph(parsedQuery, options) {
    const userDept = options.department || 'default';
    const userLevel = options.securityLevel || 'public';

    const nodeIds = new Set();

    if (parsedQuery.entities && parsedQuery.entities.length > 0) {
      for (const entity of parsedQuery.entities) {
        const nodes = this.graphStore.searchNodes(entity.name, { limit: 5 });
        for (const node of nodes) {
          if (node.canAccess(userDept, userLevel)) {
            nodeIds.add(node.id);
          }
        }
      }
    }

    if (parsedQuery.keywords && parsedQuery.keywords.length > 0) {
      for (const keyword of parsedQuery.keywords) {
        const nodes = this.graphStore.searchNodes(keyword, { limit: 10 });
        for (const node of nodes) {
          if (node.canAccess(userDept, userLevel)) {
            nodeIds.add(node.id);
          }
        }
      }
    }

    const depth = parsedQuery.depth || options.depth || 2;
    const subgraph = this.graphStore.getSubgraph(Array.from(nodeIds), depth);

    subgraph.nodes = subgraph.nodes.filter(n =>
      this._canAccessNode(n, userDept, userLevel));
    subgraph.edges = subgraph.edges.filter(e =>
      this._canAccessEdge(e, userDept, userLevel));

    return subgraph;
  }

  _canAccessNode(node, dept, level) {
    const securityLevels = ['public', 'internal', 'secret', 'top_secret'];
    const userLevel = securityLevels.indexOf(level);
    const nodeLevel = securityLevels.indexOf(node.securityLevel);
    if (userLevel < nodeLevel) return false;
    if (node.department !== 'default' && node.department !== dept) return false;
    return true;
  }

  _canAccessEdge(edge, dept, level) {
    const securityLevels = ['public', 'internal', 'secret', 'top_secret'];
    const userLevel = securityLevels.indexOf(level);
    const edgeLevel = securityLevels.indexOf(edge.securityLevel);
    if (userLevel < edgeLevel) return false;
    if (edge.department !== 'default' && edge.department !== dept) return false;
    return true;
  }

  async _generateAnswer(query, parsedQuery, subgraph, options) {
    let bestAnswer = null;
    let bestScore = 0;

    for (const generator of this.answerGenerators) {
      try {
        const result = await generator.generate(query, parsedQuery, subgraph, options);
        if (result && result.confidence > bestScore) {
          bestScore = result.confidence;
          bestAnswer = result;
        }
      } catch (e) {
        console.error(`Generator ${generator.name} error:`, e);
      }
    }

    if (!bestAnswer) {
      bestAnswer = this._fallbackAnswer(query, subgraph);
    }

    return bestAnswer;
  }

  _fallbackAnswer(query, subgraph) {
    const nodeCount = subgraph.nodes.length;
    const edgeCount = subgraph.edges.length;

    return {
      text: `找到 ${nodeCount} 个相关实体和 ${edgeCount} 条关系。`,
      confidence: 0.3,
      type: 'summary',
      highlights: []
    };
  }

  async _collectEvidence(subgraph, answer, options) {
    const evidence = {
      nodes: [],
      edges: [],
      passages: []
    };

    for (const node of subgraph.nodes) {
      if (node.evidence && node.evidence.length > 0) {
        evidence.nodes.push({
          nodeId: node.id,
          nodeLabel: node.label,
          evidence: node.evidence.slice(0, 3)
        });
      }
    }

    for (const edge of subgraph.edges) {
      if (edge.evidence && edge.evidence.length > 0) {
        evidence.edges.push({
          edgeId: edge.id,
          edgeLabel: edge.label,
          evidence: edge.evidence.slice(0, 3)
        });
      }
    }

    return evidence;
  }

  async importDocument(documentId, content, options = {}) {
    const extractionResult = await this.extractionPipeline.process(documentId, content, options);

    const nodeDataList = extractionResult.entities.map(ent => ({
      label: ent.text,
      properties: {
        type: ent.type,
        ...ent.properties
      },
      source: 'extracted',
      evidence: [{
        documentId,
        snippet: ent.text,
        confidence: ent.confidence
      }]
    }));

    const nodes = [];
    for (const nodeData of nodeDataList) {
      const alignment = this.alignmentEngine.alignEntity(nodeData);
      if (alignment.bestMatch) {
        const existing = this.graphStore.getNode(alignment.bestMatch.entity.id);
        if (existing) {
          const merged = this.alignmentEngine.mergeEntity(nodeData, existing, options.userId);
          nodes.push(merged.merged);
        }
      } else {
        const newNode = this.graphStore.addNode(nodeData, options.userId);
        nodes.push(newNode);
      }
    }

    const edges = [];
    for (const rel of extractionResult.relations) {
      const sourceNode = nodes.find(n => n.label === rel.sourceText);
      const targetNode = nodes.find(n => n.label === rel.targetText);

      if (sourceNode && targetNode) {
        try {
          const edge = this.graphStore.addEdge({
            source: sourceNode.id,
            target: targetNode.id,
            label: rel.label,
            confidence: rel.confidence,
            sourceDoc: documentId,
            evidence: rel.evidence
          }, options.userId);
          edges.push(edge);
        } catch (e) {
          console.error('Edge creation error:', e);
        }
      }
    }

    return {
      documentId,
      nodes,
      edges,
      extractionConfidence: extractionResult.confidence
    };
  }
}

class GraphService {
  constructor() {
    this.graphStore = new GraphStore();
    this.queryOrchestrator = new QueryOrchestrator(this.graphStore);
    this.versions = [];
    this.currentVersion = 0;
    this.versionStore = new Map();
  }

  getStats() {
    return this.graphStore.getStats();
  }

  addNode(nodeData, userId = 'system') {
    const node = this.graphStore.addNode(nodeData, userId);
    return node.toJSON();
  }

  getNode(nodeId) {
    const node = this.graphStore.getNode(nodeId);
    return node ? node.toJSON() : null;
  }

  updateNode(nodeId, updates, userId = 'system') {
    const node = this.graphStore.updateNode(nodeId, updates, userId);
    return node ? node.toJSON() : null;
  }

  deleteNode(nodeId, userId = 'system') {
    return this.graphStore.deleteNode(nodeId, userId);
  }

  addEdge(edgeData, userId = 'system') {
    const edge = this.graphStore.addEdge(edgeData, userId);
    return edge.toJSON();
  }

  getEdge(edgeId) {
    const edge = this.graphStore.getEdge(edgeId);
    return edge ? edge.toJSON() : null;
  }

  updateEdge(edgeId, updates, userId = 'system') {
    const edge = this.graphStore.updateEdge(edgeId, updates, userId);
    return edge ? edge.toJSON() : null;
  }

  deleteEdge(edgeId, userId = 'system') {
    return this.graphStore.deleteEdge(edgeId, userId);
  }

  searchNodes(query, options = {}) {
    const nodes = this.graphStore.searchNodes(query, options);
    return nodes.map(n => n.toJSON());
  }

  getSubgraph(nodeIds, depth = 1) {
    return this.graphStore.getSubgraph(nodeIds, depth);
  }

  shortestPath(startId, endId, options = {}) {
    return this.graphStore.shortestPath(startId, endId, options);
  }

  getNeighbors(nodeId, direction = 'both') {
    const neighborIds = this.graphStore.getNeighbors(nodeId, direction);
    return neighborIds.map(id => {
      const node = this.graphStore.getNode(id);
      return node ? node.toJSON() : null;
    }).filter(Boolean);
  }

  async query(query, options = {}) {
    return this.queryOrchestrator.processNaturalLanguageQuery(query, options);
  }

  async importDocument(documentId, content, options = {}) {
    return this.queryOrchestrator.importDocument(documentId, content, options);
  }

  createVersion(description = '', userId = 'system') {
    const versionNumber = this.currentVersion + 1;
    const version = new GraphVersion(versionNumber, description);
    version.author = userId;

    this.versionStore.set(versionNumber, {
      versionNumber,
      description,
      timestamp: new Date().toISOString(),
      author: userId,
      snapshot: this.graphStore.toJSON()
    });

    this.versions.push(versionNumber);
    this.currentVersion = versionNumber;

    this.graphStore.auditLog.log('create_version', userId, 'version', versionNumber, {
      description
    });

    return {
      versionNumber,
      description,
      timestamp: version.timestamp
    };
  }

  getVersion(versionNumber) {
    return this.versionStore.get(versionNumber) || null;
  }

  listVersions(limit = 20) {
    return this.versions.slice(-limit).reverse().map(v => {
      const version = this.versionStore.get(v);
      return {
        versionNumber: version.versionNumber,
        description: version.description,
        timestamp: version.timestamp,
        author: version.author
      };
    });
  }

  rollbackToVersion(versionNumber, userId = 'system') {
    const version = this.versionStore.get(versionNumber);
    if (!version) {
      throw new Error(`Version ${versionNumber} not found`);
    }

    const currentSnapshot = this.graphStore.toJSON();
    const rollbackVersion = this.currentVersion + 1;
    this.versionStore.set(rollbackVersion, {
      versionNumber: rollbackVersion,
      description: `Rollback to version ${versionNumber}`,
      timestamp: new Date().toISOString(),
      author: userId,
      snapshot: currentSnapshot
    });
    this.versions.push(rollbackVersion);

    this.graphStore.importGraph(version.snapshot, userId);
    this.currentVersion = rollbackVersion;

    this.graphStore.auditLog.log('rollback', userId, 'version', versionNumber, {
      rollbackToVersion: versionNumber,
      newVersion: rollbackVersion
    });

    return {
      rolledBackTo: versionNumber,
      newVersion: rollbackVersion,
      stats: this.graphStore.getStats()
    };
  }

  diffVersions(version1, version2) {
    const v1 = this.versionStore.get(version1);
    const v2 = this.versionStore.get(version2);

    if (!v1 || !v2) {
      throw new Error('One or both versions not found');
    }

    const nodes1 = new Map(v1.snapshot.nodes.map(n => [n.id, n]));
    const nodes2 = new Map(v2.snapshot.nodes.map(n => [n.id, n]));
    const edges1 = new Map(v1.snapshot.edges.map(e => [e.id, e]));
    const edges2 = new Map(v2.snapshot.edges.map(e => [e.id, e]));

    const nodeChanges = {
      added: [],
      removed: [],
      modified: []
    };

    for (const [id, node] of nodes2) {
      if (!nodes1.has(id)) {
        nodeChanges.added.push(node);
      } else {
        const oldNode = nodes1.get(id);
        if (JSON.stringify(oldNode) !== JSON.stringify(node)) {
          nodeChanges.modified.push({
            before: oldNode,
            after: node
          });
        }
      }
    }

    for (const [id, node] of nodes1) {
      if (!nodes2.has(id)) {
        nodeChanges.removed.push(node);
      }
    }

    const edgeChanges = {
      added: [],
      removed: [],
      modified: []
    };

    for (const [id, edge] of edges2) {
      if (!edges1.has(id)) {
        edgeChanges.added.push(edge);
      } else {
        const oldEdge = edges1.get(id);
        if (JSON.stringify(oldEdge) !== JSON.stringify(edge)) {
          edgeChanges.modified.push({
            before: oldEdge,
            after: edge
          });
        }
      }
    }

    for (const [id, edge] of edges1) {
      if (!edges2.has(id)) {
        edgeChanges.removed.push(edge);
      }
    }

    return {
      version1,
      version2,
      nodes: nodeChanges,
      edges: edgeChanges,
      summary: {
        nodesAdded: nodeChanges.added.length,
        nodesRemoved: nodeChanges.removed.length,
        nodesModified: nodeChanges.modified.length,
        edgesAdded: edgeChanges.added.length,
        edgesRemoved: edgeChanges.removed.length,
        edgesModified: edgeChanges.modified.length
      }
    };
  }

  getAuditLogs(options = {}) {
    return this.graphStore.auditLog.query(options);
  }

  exportGraph() {
    return this.graphStore.exportGraph();
  }

  importGraph(data, userId = 'system') {
    return this.graphStore.importGraph(data, userId);
  }
}

module.exports = {
  QueryOrchestrator,
  GraphService
};
