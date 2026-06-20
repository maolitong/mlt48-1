const express = require('express');
const cors = require('cors');
const path = require('path');
const { GraphService } = require('../graph-service');
const { NLQueryParser, AnswerPathHighlighter } = require('../../nl-query');
const { Permission, AuditService, DataSecurityManager } = require('../../security');
const { IncrementalUpdateManager } = require('../../incremental-updates');
const { ExtractionPipeline } = require('../../extraction-pipeline');
const { EntityAlignmentEngine } = require('../../entity-alignment');

class GraphServer {
  constructor(port = 3000) {
    this.port = port;
    this.app = express();
    this.graphService = new GraphService();
    this.permission = new Permission();
    this.auditService = new AuditService();
    this.securityManager = new DataSecurityManager();
    this.updateManager = new IncrementalUpdateManager(this.graphService.graphStore);
    this.nlParser = new NLQueryParser();
    this.answerHighlighter = new AnswerPathHighlighter();
    this.extractionPipeline = new ExtractionPipeline();
    this.alignmentEngine = new EntityAlignmentEngine(this.graphService.graphStore);

    this._setupMiddleware();
    this._setupRoutes();
    this._initSampleData();
  }

  _setupMiddleware() {
    this.app.use(cors());
    this.app.use(express.json({ limit: '50mb' }));
    this.app.use(express.static(path.join(__dirname, '..', '..', 'public')));

    this.app.use((req, res, next) => {
      const userId = req.headers['x-user-id'] || 'guest_user';
      req.userId = userId;

      if (!this.permission.getUser(userId)) {
        this.permission.addUser(userId, {
          username: userId,
          role: 'viewer',
          department: 'default'
        });
      }

      req.user = this.permission.getUser(userId);
      next();
    });
  }

  _setupRoutes() {
    this.app.get('/api/health', (req, res) => {
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    this.app.get('/api/stats', (req, res) => {
      const stats = this.graphService.getStats();
      res.json({ success: true, data: stats });
    });

    this.app.get('/api/nodes/search', (req, res) => {
      const { q, limit = 20, type } = req.query;
      let nodes = this.graphService.searchNodes(q, { limit: parseInt(limit) });

      nodes = nodes.filter(node =>
        this.permission.canAccessNode(req.userId, node)
      );

      if (type) {
        nodes = nodes.filter(n => n.properties?.type === type || n.label === type);
      }

      this.auditService.log('search_nodes', req.userId, 'node', null, { query: q });

      res.json({ success: true, data: nodes });
    });

    this.app.get('/api/nodes/:id', (req, res) => {
      const node = this.graphService.getNode(req.params.id);
      if (!node) {
        return res.status(404).json({ success: false, error: 'Node not found' });
      }

      if (!this.permission.canAccessNode(req.userId, node)) {
        return res.status(403).json({ success: false, error: 'Access denied' });
      }

      this.auditService.log('view_node', req.userId, 'node', req.params.id);

      res.json({ success: true, data: node });
    });

    this.app.post('/api/nodes', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'node.create')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      const node = this.graphService.addNode(req.body, req.userId);
      this.auditService.log('create_node', req.userId, 'node', node.id);

      res.json({ success: true, data: node });
    });

    this.app.put('/api/nodes/:id', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'node.update')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      const node = this.graphService.updateNode(req.params.id, req.body, req.userId);
      if (!node) {
        return res.status(404).json({ success: false, error: 'Node not found' });
      }

      this.auditService.log('update_node', req.userId, 'node', req.params.id);

      res.json({ success: true, data: node });
    });

    this.app.delete('/api/nodes/:id', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'node.delete')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      const result = this.graphService.deleteNode(req.params.id, req.userId);
      this.auditService.log('delete_node', req.userId, 'node', req.params.id);

      res.json({ success: result });
    });

    this.app.get('/api/nodes/:id/neighbors', (req, res) => {
      const { direction = 'both', depth = 1 } = req.query;
      const neighbors = this.graphService.getNeighbors(req.params.id, direction);

      const filtered = neighbors.filter(node =>
        this.permission.canAccessNode(req.userId, node)
      );

      this.auditService.log('view_neighbors', req.userId, 'node', req.params.id);

      res.json({ success: true, data: filtered });
    });

    this.app.get('/api/edges/:id', (req, res) => {
      const edge = this.graphService.getEdge(req.params.id);
      if (!edge) {
        return res.status(404).json({ success: false, error: 'Edge not found' });
      }

      if (!this.permission.canAccessEdge(req.userId, edge)) {
        return res.status(403).json({ success: false, error: 'Access denied' });
      }

      res.json({ success: true, data: edge });
    });

    this.app.post('/api/edges', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'edge.create')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      try {
        const edge = this.graphService.addEdge(req.body, req.userId);
        this.auditService.log('create_edge', req.userId, 'edge', edge.id);
        res.json({ success: true, data: edge });
      } catch (e) {
        res.status(400).json({ success: false, error: e.message });
      }
    });

    this.app.get('/api/subgraph', (req, res) => {
      const { nodeIds, depth = 1 } = req.query;
      const ids = Array.isArray(nodeIds) ? nodeIds : [nodeIds];
      const subgraph = this.graphService.getSubgraph(ids, parseInt(depth));

      subgraph.nodes = subgraph.nodes.filter(n =>
        this.permission.canAccessNode(req.userId, n)
      );
      subgraph.edges = subgraph.edges.filter(e =>
        this.permission.canAccessEdge(req.userId, e)
      );

      this.auditService.log('view_subgraph', req.userId, 'graph', null, {
        nodeCount: subgraph.nodes.length,
        edgeCount: subgraph.edges.length
      });

      res.json({ success: true, data: subgraph });
    });

    this.app.post('/api/query', async (req, res) => {
      const { query, depth = 2 } = req.body;

      const parsedQuery = await this.nlParser.parse(query);

      const nodeIds = [];
      for (const keyword of parsedQuery.keywords) {
        const nodes = this.graphService.searchNodes(keyword, { limit: 5 });
        for (const node of nodes) {
          if (this.permission.canAccessNode(req.userId, node) && !nodeIds.includes(node.id)) {
            nodeIds.push(node.id);
          }
        }
      }

      let subgraph = { nodes: [], edges: [] };
      let answerPath = { nodes: [], edges: [] };
      let evidence = [];

      if (nodeIds.length > 0) {
        subgraph = this.graphService.getSubgraph(nodeIds, parseInt(depth));

        subgraph.nodes = subgraph.nodes.filter(n =>
          this.permission.canAccessNode(req.userId, n)
        );
        subgraph.edges = subgraph.edges.filter(e =>
          this.permission.canAccessEdge(req.userId, e)
        );

        answerPath = { nodes: nodeIds, edges: [] };

        const highlightedSubgraph = this.answerHighlighter.highlightAnswer(
          subgraph,
          answerPath
        );

        const answerWithPath = this.answerHighlighter.buildAnswerWithPath(
          query,
          { text: '', confidence: 0.5 },
          subgraph,
          answerPath
        );
        evidence = answerWithPath.evidence;

        subgraph = highlightedSubgraph;
      }

      const answerText = this.answerHighlighter.generateAnswerText(
        query,
        parsedQuery,
        subgraph,
        answerPath
      );

      this.auditService.log('execute_query', req.userId, 'query', null, { query });

      res.json({
        success: true,
        data: {
          query,
          parsedQuery,
          answer: answerText,
          subgraph,
          path: answerPath,
          evidence,
          nodeCount: subgraph.nodes.length,
          edgeCount: subgraph.edges.length
        }
      });
    });

    this.app.get('/api/path', (req, res) => {
      const { start, end } = req.query;
      const path = this.graphService.shortestPath(start, end);

      if (!path) {
        return res.json({ success: true, data: null });
      }

      const nodesAccessible = path.nodes.every(id => {
        const node = this.graphService.getNode(id);
        return node && this.permission.canAccessNode(req.userId, node);
      });

      if (!nodesAccessible) {
        return res.status(403).json({ success: false, error: 'Access denied' });
      }

      this.auditService.log('find_path', req.userId, 'graph', null, {
        start,
        end
      });

      res.json({ success: true, data: path });
    });

    this.app.post('/api/import/document', async (req, res) => {
      const { documentId, content, format = 'txt' } = req.body;

      const result = await this.graphService.importDocument(documentId, content, {
        userId: req.userId
      });

      this.auditService.log('import_document', req.userId, 'document', documentId, {
        nodeCount: result.nodes.length,
        edgeCount: result.edges.length
      });

      res.json({ success: true, data: result });
    });

    this.app.get('/api/versions', (req, res) => {
      const versions = this.graphService.listVersions();
      res.json({ success: true, data: versions });
    });

    this.app.post('/api/versions', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'version.create')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      const { description = '' } = req.body;
      const version = this.graphService.createVersion(description, req.userId);

      this.auditService.log('create_version', req.userId, 'version', version.versionNumber);

      res.json({ success: true, data: version });
    });

    this.app.get('/api/versions/:version', (req, res) => {
      const version = this.graphService.getVersion(parseInt(req.params.version));
      if (!version) {
        return res.status(404).json({ success: false, error: 'Version not found' });
      }
      res.json({ success: true, data: version });
    });

    this.app.post('/api/versions/:version/rollback', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'version.rollback')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      try {
        const result = this.graphService.rollbackToVersion(
          parseInt(req.params.version),
          req.userId
        );
        this.auditService.log('rollback_version', req.userId, 'version', req.params.version);
        res.json({ success: true, data: result });
      } catch (e) {
        res.status(400).json({ success: false, error: e.message });
      }
    });

    this.app.get('/api/versions/diff/:v1/:v2', (req, res) => {
      try {
        const diff = this.graphService.diffVersions(
          parseInt(req.params.v1),
          parseInt(req.params.v2)
        );
        res.json({ success: true, data: diff });
      } catch (e) {
        res.status(400).json({ success: false, error: e.message });
      }
    });

    this.app.get('/api/audit', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'audit.read')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      const logs = this.graphService.getAuditLogs(req.query);
      res.json({ success: true, data: logs });
    });

    this.app.get('/api/permissions/me', (req, res) => {
      const user = this.permission.getUser(req.userId);
      res.json({
        success: true,
        data: {
          user,
          permissions: user?.permissions || [],
          department: user?.department,
          securityLevel: user?.securityLevel
        }
      });
    });

    this.app.get('/api/departments', (req, res) => {
      const departments = this.permission.listDepartments();
      res.json({ success: true, data: departments });
    });

    this.app.get('/api/updates/stats', (req, res) => {
      const stats = this.updateManager.getUpdateStats();
      res.json({ success: true, data: stats });
    });

    this.app.post('/api/updates/apply', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'update.apply')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      const result = this.updateManager.processPendingUpdates({
        userId: req.userId
      });

      this.auditService.log('apply_updates', req.userId, 'update', null, {
        processed: result.processed
      });

      res.json({ success: true, data: result });
    });

    this.app.get('/api/graph/export', (req, res) => {
      const data = this.graphService.exportGraph();
      res.json({ success: true, data });
    });

    this.app.post('/api/graph/import', (req, res) => {
      if (!this.permission.hasPermission(req.userId, 'graph.import')) {
        return res.status(403).json({ success: false, error: 'Permission denied' });
      }

      const result = this.graphService.importGraph(req.body, req.userId);
      this.auditService.log('import_graph', req.userId, 'graph', null, result);

      res.json({ success: true, data: result });
    });

    this.app.post('/api/extraction/extract', async (req, res) => {
      const { documentId, content, format = 'txt' } = req.body;

      const result = await this.extractionPipeline.process(documentId, content, { format });

      this.auditService.log('extract_entities', req.userId, 'document', documentId, {
        entityCount: result.entities.length,
        relationCount: result.relations.length
      });

      res.json({ success: true, data: result.toJSON() });
    });

    this.app.post('/api/alignment/align', (req, res) => {
      const { entities } = req.body;
      const results = this.alignmentEngine.alignBatch(entities);
      res.json({ success: true, data: results });
    });

    this.app.get('/', (req, res) => {
      res.sendFile(path.join(__dirname, '..', '..', 'public', 'index.html'));
    });
  }

  _initSampleData() {
    const sampleNodes = [
      { label: '阿里巴巴集团', properties: { type: 'ORGANIZATION', industry: '互联网', founded: '1999年' }, department: 'default', securityLevel: 'public' },
      { label: '腾讯科技', properties: { type: 'ORGANIZATION', industry: '互联网', founded: '1998年' }, department: 'default', securityLevel: 'public' },
      { label: '马云', properties: { type: 'PERSON', position: '创始人' }, department: 'default', securityLevel: 'public' },
      { label: '马化腾', properties: { type: 'PERSON', position: '创始人' }, department: 'default', securityLevel: 'public' },
      { label: '杭州市', properties: { type: 'LOCATION', province: '浙江省' }, department: 'default', securityLevel: 'public' },
      { label: '深圳市', properties: { type: 'LOCATION', province: '广东省' }, department: 'default', securityLevel: 'public' },
      { label: '淘宝网', properties: { type: 'CONCEPT', category: '电商平台' }, department: 'default', securityLevel: 'public' },
      { label: '微信', properties: { type: 'CONCEPT', category: '社交软件' }, department: 'default', securityLevel: 'public' },
      { label: '1999年', properties: { type: 'DATE', year: 1999 }, department: 'default', securityLevel: 'public' },
      { label: '1998年', properties: { type: 'DATE', year: 1998 }, department: 'default', securityLevel: 'public' }
    ];

    const nodeIds = [];
    for (const nodeData of sampleNodes) {
      const node = this.graphService.addNode(nodeData, 'system');
      nodeIds.push(node.id);
    }

    const [alibabaId, tencentId, mayunId, mahuatengId, hangzhouId, shenzhenId, taobaoId, weixinId, year1999Id, year1998Id] = nodeIds;

    const sampleEdges = [
      { source: mayunId, target: alibabaId, label: '创立', confidence: 0.9 },
      { source: mahuatengId, target: tencentId, label: '创立', confidence: 0.9 },
      { source: alibabaId, target: hangzhouId, label: '总部位于', confidence: 0.85 },
      { source: tencentId, target: shenzhenId, label: '总部位于', confidence: 0.85 },
      { source: alibabaId, target: taobaoId, label: '拥有', confidence: 0.8 },
      { source: tencentId, target: weixinId, label: '拥有', confidence: 0.8 },
      { source: alibabaId, target: year1999Id, label: '成立于', confidence: 0.9 },
      { source: tencentId, target: year1998Id, label: '成立于', confidence: 0.9 },
      { source: alibabaId, target: tencentId, label: '竞争关系', confidence: 0.7 },
      { source: taobaoId, target: weixinId, label: '竞争关系', confidence: 0.6 }
    ];

    for (const edgeData of sampleEdges) {
      try {
        this.graphService.addEdge(edgeData, 'system');
      } catch (e) {
        console.error('Edge creation error:', e.message);
      }
    }

    this.permission.addUser('admin_user', {
      username: 'admin',
      role: 'admin',
      department: 'default'
    });

    this.permission.addUser('editor_user', {
      username: 'editor',
      role: 'editor',
      department: 'default'
    });

    this.graphService.createVersion('初始版本', 'system');

    console.log('Sample data initialized');
  }

  start() {
    this.app.listen(this.port, () => {
      console.log(`Knowledge Graph Server running on http://localhost:${this.port}`);
      console.log(`API docs: http://localhost:${this.port}/api/health`);
    });
  }
}

module.exports = GraphServer;

if (require.main === module) {
  const server = new GraphServer(3000);
  server.start();
}
