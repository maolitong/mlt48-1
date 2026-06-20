const { GraphNode, GraphEdge, GraphVersion, AuditLog } = require('../core/data-models');
const { v4: uuidv4 } = require('uuid');
const _ = require('lodash');

class GraphStore {
  constructor() {
    this.nodes = new Map();
    this.edges = new Map();
    this.nodeIndex = new Map();
    this.edgeIndex = new Map();
    this.adjacencyList = new Map();
    this.reverseAdjacencyList = new Map();
    this.versions = [];
    this.currentVersion = 0;
    this.auditLog = new AuditLog();
    this.aliasIndex = new Map();
  }

  addNode(nodeData, userId = 'system') {
    const node = new GraphNode(nodeData);
    this.nodes.set(node.id, node);

    const labelKey = node.label.toLowerCase();
    if (!this.nodeIndex.has(labelKey)) {
      this.nodeIndex.set(labelKey, []);
    }
    this.nodeIndex.get(labelKey).push(node.id);

    for (const alias of node.aliases) {
      const aliasKey = alias.toLowerCase();
      if (!this.aliasIndex.has(aliasKey)) {
        this.aliasIndex.set(aliasKey, []);
      }
      if (!this.aliasIndex.get(aliasKey).includes(node.id)) {
        this.aliasIndex.get(aliasKey).push(node.id);
      }
    }

    if (!this.adjacencyList.has(node.id)) {
      this.adjacencyList.set(node.id, []);
    }
    if (!this.reverseAdjacencyList.has(node.id)) {
      this.reverseAdjacencyList.set(node.id, []);
    }

    this.auditLog.log('create_node', userId, 'node', node.id, {
      label: node.label,
      properties: node.properties
    });

    return node;
  }

  getNode(nodeId) {
    return this.nodes.get(nodeId) || null;
  }

  updateNode(nodeId, updates, userId = 'system') {
    const node = this.nodes.get(nodeId);
    if (!node) return null;

    const beforeNode = new GraphNode(node.toJSON());

    if (updates.label !== undefined) node.label = updates.label;
    if (updates.properties !== undefined) {
      node.properties = { ...node.properties, ...updates.properties };
    }
    if (updates.validFrom !== undefined) node.validFrom = updates.validFrom;
    if (updates.validTo !== undefined) node.validTo = updates.validTo;
    if (updates.department !== undefined) node.department = updates.department;
    if (updates.securityLevel !== undefined) node.securityLevel = updates.securityLevel;
    if (updates.source !== undefined) node.source = updates.source;

    if (updates.aliases) {
      for (const alias of updates.aliases) {
        node.addAlias(alias);
        const aliasKey = alias.toLowerCase();
        if (!this.aliasIndex.has(aliasKey)) {
          this.aliasIndex.set(aliasKey, []);
        }
        if (!this.aliasIndex.get(aliasKey).includes(node.id)) {
          this.aliasIndex.get(aliasKey).push(node.id);
        }
      }
    }

    if (updates.evidence) {
      for (const ev of updates.evidence) {
        node.addEvidence(ev.documentId, ev.snippet, ev.confidence);
      }
    }

    node.version += 1;
    node.updatedAt = new Date().toISOString();

    this.auditLog.log('update_node', userId, 'node', nodeId, {
      before: beforeNode.toJSON(),
      after: node.toJSON()
    });

    return node;
  }

  deleteNode(nodeId, userId = 'system') {
    const node = this.nodes.get(nodeId);
    if (!node) return false;

    const outgoingEdges = this.adjacencyList.get(nodeId) || [];
    const incomingEdges = this.reverseAdjacencyList.get(nodeId) || [];

    for (const edgeId of [...outgoingEdges, ...incomingEdges]) {
      this.deleteEdge(edgeId, userId);
    }

    const labelKey = node.label.toLowerCase();
    if (this.nodeIndex.has(labelKey)) {
      const idx = this.nodeIndex.get(labelKey).indexOf(nodeId);
      if (idx > -1) {
        this.nodeIndex.get(labelKey).splice(idx, 1);
      }
    }

    for (const alias of node.aliases) {
      const aliasKey = alias.toLowerCase();
      if (this.aliasIndex.has(aliasKey)) {
        const idx = this.aliasIndex.get(aliasKey).indexOf(nodeId);
        if (idx > -1) {
          this.aliasIndex.get(aliasKey).splice(idx, 1);
        }
      }
    }

    this.adjacencyList.delete(nodeId);
    this.reverseAdjacencyList.delete(nodeId);
    this.nodes.delete(nodeId);

    this.auditLog.log('delete_node', userId, 'node', nodeId, {
      label: node.label
    });

    return true;
  }

  addEdge(edgeData, userId = 'system') {
    const { source, target, label } = edgeData;
    if (!this.nodes.has(source) || !this.nodes.has(target)) {
      throw new Error('Source or target node does not exist');
    }

    const edge = new GraphEdge(edgeData);
    this.edges.set(edge.id, edge);

    if (!this.adjacencyList.has(source)) {
      this.adjacencyList.set(source, []);
    }
    this.adjacencyList.get(source).push(edge.id);

    if (!this.reverseAdjacencyList.has(target)) {
      this.reverseAdjacencyList.set(target, []);
    }
    this.reverseAdjacencyList.get(target).push(edge.id);

    const edgeKey = `${label.toLowerCase()}`;
    if (!this.edgeIndex.has(edgeKey)) {
      this.edgeIndex.set(edgeKey, []);
    }
    this.edgeIndex.get(edgeKey).push(edge.id);

    this.auditLog.log('create_edge', userId, 'edge', edge.id, {
      source,
      target,
      label
    });

    return edge;
  }

  getEdge(edgeId) {
    return this.edges.get(edgeId) || null;
  }

  updateEdge(edgeId, updates, userId = 'system') {
    const edge = this.edges.get(edgeId);
    if (!edge) return null;

    const beforeEdge = new GraphEdge(edge.toJSON());

    if (updates.label !== undefined) edge.label = updates.label;
    if (updates.properties !== undefined) {
      edge.properties = { ...edge.properties, ...updates.properties };
    }
    if (updates.validFrom !== undefined) edge.validFrom = updates.validFrom;
    if (updates.validTo !== undefined) edge.validTo = updates.validTo;
    if (updates.department !== undefined) edge.department = updates.department;
    if (updates.securityLevel !== undefined) edge.securityLevel = updates.securityLevel;
    if (updates.confidence !== undefined) edge.confidence = updates.confidence;

    if (updates.evidence) {
      for (const ev of updates.evidence) {
        edge.addEvidence(ev.documentId, ev.snippet, ev.confidence);
      }
    }

    edge.version += 1;
    edge.updatedAt = new Date().toISOString();

    this.auditLog.log('update_edge', userId, 'edge', edgeId, {
      before: beforeEdge.toJSON(),
      after: edge.toJSON()
    });

    return edge;
  }

  deleteEdge(edgeId, userId = 'system') {
    const edge = this.edges.get(edgeId);
    if (!edge) return false;

    const sourceEdges = this.adjacencyList.get(edge.source);
    if (sourceEdges) {
      const idx = sourceEdges.indexOf(edgeId);
      if (idx > -1) sourceEdges.splice(idx, 1);
    }

    const targetEdges = this.reverseAdjacencyList.get(edge.target);
    if (targetEdges) {
      const idx = targetEdges.indexOf(edgeId);
      if (idx > -1) targetEdges.splice(idx, 1);
    }

    const edgeKey = edge.label.toLowerCase();
    if (this.edgeIndex.has(edgeKey)) {
      const idx = this.edgeIndex.get(edgeKey).indexOf(edgeId);
      if (idx > -1) {
        this.edgeIndex.get(edgeKey).splice(idx, 1);
      }
    }

    this.edges.delete(edgeId);

    this.auditLog.log('delete_edge', userId, 'edge', edgeId, {
      source: edge.source,
      target: edge.target,
      label: edge.label
    });

    return true;
  }

  getNeighbors(nodeId, direction = 'both') {
    const neighbors = new Set();

    if (direction === 'out' || direction === 'both') {
      const outEdges = this.adjacencyList.get(nodeId) || [];
      for (const edgeId of outEdges) {
        const edge = this.edges.get(edgeId);
        if (edge) neighbors.add(edge.target);
      }
    }

    if (direction === 'in' || direction === 'both') {
      const inEdges = this.reverseAdjacencyList.get(nodeId) || [];
      for (const edgeId of inEdges) {
        const edge = this.edges.get(edgeId);
        if (edge) neighbors.add(edge.source);
      }
    }

    return Array.from(neighbors);
  }

  getEdgesBetween(sourceId, targetId) {
    const outEdges = this.adjacencyList.get(sourceId) || [];
    const result = [];

    for (const edgeId of outEdges) {
      const edge = this.edges.get(edgeId);
      if (edge && edge.target === targetId) {
        result.push(edge);
      }
    }

    return result;
  }

  findNodesByLabel(label) {
    const labelKey = label.toLowerCase();
    const nodeIds = this.nodeIndex.get(labelKey) || [];
    return nodeIds.map(id => this.nodes.get(id)).filter(Boolean);
  }

  findNodesByAlias(alias) {
    const aliasKey = alias.toLowerCase();
    const nodeIds = this.aliasIndex.get(aliasKey) || [];
    return nodeIds.map(id => this.nodes.get(id)).filter(Boolean);
  }

  findNodesByProperty(key, value) {
    const results = [];
    for (const node of this.nodes.values()) {
      if (node.properties[key] === value) {
        results.push(node);
      }
    }
    return results;
  }

  searchNodes(query, options = {}) {
    const { limit = 20, fuzzy = false } = options;
    const results = [];
    const queryLower = query.toLowerCase();

    for (const node of this.nodes.values()) {
      let score = 0;

      if (node.label.toLowerCase() === queryLower) {
        score = 100;
      } else if (node.label.toLowerCase().includes(queryLower)) {
        score = 70;
      }

      for (const alias of node.aliases) {
        if (alias.toLowerCase() === queryLower) {
          score = Math.max(score, 90);
        } else if (alias.toLowerCase().includes(queryLower)) {
          score = Math.max(score, 60);
        }
      }

      for (const [key, value] of Object.entries(node.properties)) {
        const strValue = String(value).toLowerCase();
        if (strValue === queryLower) {
          score = Math.max(score, 50);
        } else if (strValue.includes(queryLower)) {
          score = Math.max(score, 30);
        }
      }

      if (score > 0) {
        results.push({ node, score });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit).map(r => r.node);
  }

  getSubgraph(nodeIds, depth = 1) {
    const subgraphNodes = new Set();
    const subgraphEdges = new Set();

    let currentLevel = [...nodeIds];
    for (let d = 0; d <= depth; d++) {
      const nextLevel = new Set();

      for (const nodeId of currentLevel) {
        if (!this.nodes.has(nodeId)) continue;
        subgraphNodes.add(nodeId);

        const outEdges = this.adjacencyList.get(nodeId) || [];
        for (const edgeId of outEdges) {
          const edge = this.edges.get(edgeId);
          if (edge) {
            subgraphEdges.add(edgeId);
            nextLevel.add(edge.target);
          }
        }

        const inEdges = this.reverseAdjacencyList.get(nodeId) || [];
        for (const edgeId of inEdges) {
          const edge = this.edges.get(edgeId);
          if (edge) {
            subgraphEdges.add(edgeId);
            nextLevel.add(edge.source);
          }
        }
      }

      currentLevel = Array.from(nextLevel).filter(id => !subgraphNodes.has(id));
    }

    return {
      nodes: Array.from(subgraphNodes).map(id => this.nodes.get(id).toJSON()),
      edges: Array.from(subgraphEdges).map(id => this.edges.get(id).toJSON())
    };
  }

  shortestPath(startId, endId, options = {}) {
    const { maxDepth = 10, edgeLabels = null } = options;

    if (startId === endId) return { nodes: [startId], edges: [] };

    const visited = new Set();
    const queue = [{ nodeId: startId, path: [startId], edges: [] }];
    visited.add(startId);

    while (queue.length > 0) {
      const current = queue.shift();

      if (current.path.length > maxDepth) continue;

      const outEdges = this.adjacencyList.get(current.nodeId) || [];

      for (const edgeId of outEdges) {
        const edge = this.edges.get(edgeId);
        if (!edge) continue;

        if (edgeLabels && !edgeLabels.includes(edge.label)) continue;

        const nextNodeId = edge.target;

        if (nextNodeId === endId) {
          return {
            nodes: [...current.path, endId],
            edges: [...current.edges, edgeId]
          };
        }

        if (!visited.has(nextNodeId)) {
          visited.add(nextNodeId);
          queue.push({
            nodeId: nextNodeId,
            path: [...current.path, nextNodeId],
            edges: [...current.edges, edgeId]
          });
        }
      }
    }

    return null;
  }

  getActiveNodes(timestamp = new Date()) {
    const results = [];
    for (const node of this.nodes.values()) {
      if (node.isActiveAt(timestamp)) {
        results.push(node);
      }
    }
    return results;
  }

  getActiveEdges(timestamp = new Date()) {
    const results = [];
    for (const edge of this.edges.values()) {
      if (edge.isActiveAt(timestamp)) {
        results.push(edge);
      }
    }
    return results;
  }

  getAccessibleNodes(userDepartment, userSecurityLevel) {
    const results = [];
    for (const node of this.nodes.values()) {
      if (node.canAccess(userDepartment, userSecurityLevel)) {
        results.push(node);
      }
    }
    return results;
  }

  getAccessibleEdges(userDepartment, userSecurityLevel) {
    const results = [];
    for (const edge of this.edges.values()) {
      if (edge.canAccess(userDepartment, userSecurityLevel)) {
        results.push(edge);
      }
    }
    return results;
  }

  getStats() {
    return {
      nodeCount: this.nodes.size,
      edgeCount: this.edges.size,
      versionCount: this.versions.length,
      currentVersion: this.currentVersion,
      labelStats: this._getLabelStats(),
      edgeLabelStats: this._getEdgeLabelStats()
    };
  }

  _getLabelStats() {
    const stats = {};
    for (const node of this.nodes.values()) {
      stats[node.label] = (stats[node.label] || 0) + 1;
    }
    return stats;
  }

  _getEdgeLabelStats() {
    const stats = {};
    for (const edge of this.edges.values()) {
      stats[edge.label] = (stats[edge.label] || 0) + 1;
    }
    return stats;
  }

  toJSON() {
    return {
      nodes: Array.from(this.nodes.values()).map(n => n.toJSON()),
      edges: Array.from(this.edges.values()).map(e => e.toJSON()),
      versions: this.versions.map(v => v.toJSON()),
      currentVersion: this.currentVersion,
      stats: this.getStats()
    };
  }

  exportGraph() {
    return this.toJSON();
  }

  importGraph(data, userId = 'system') {
    this.nodes.clear();
    this.edges.clear();
    this.nodeIndex.clear();
    this.edgeIndex.clear();
    this.adjacencyList.clear();
    this.reverseAdjacencyList.clear();
    this.aliasIndex.clear();

    for (const nodeData of data.nodes || []) {
      this.addNode(nodeData, userId);
    }

    for (const edgeData of data.edges || []) {
      this.addEdge(edgeData, userId);
    }

    return this.getStats();
  }
}

module.exports = GraphStore;
