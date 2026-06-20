class KnowledgeGraphApp {
  constructor() {
    this.apiBase = '/api';
    this.currentGraph = { nodes: [], edges: [] };
    this.selectedNode = null;
    this.simulation = null;
    this.svg = null;
    this.g = null;
    this.zoom = null;
    this.nodeSize = 15;
    this.showLabels = true;
    this.colorScale = null;
    this.highlightedNodes = new Set();
    this.highlightedEdges = new Set();
    this.evidenceNodes = new Set();
    this.evidenceEdges = new Set();

    this.init();
  }

  init() {
    this.setupColorScale();
    this.setupSvg();
    this.setupEvents();
    this.loadStats();
    this.loadVersions();
    this.loadInitialGraph();
  }

  setupColorScale() {
    this.colorScale = d3.scaleOrdinal()
      .domain(['ORGANIZATION', 'PERSON', 'LOCATION', 'CONCEPT', 'DATE', 'unknown'])
      .range(['#1890ff', '#52c41a', '#fa8c16', '#722ed1', '#eb2f96', '#999']);
  }

  setupSvg() {
    const container = document.getElementById('graphSvg');
    const width = container.clientWidth;
    const height = container.clientHeight;

    this.svg = d3.select('#graphSvg')
      .append('svg')
      .attr('width', '100%')
      .attr('height', '100%')
      .attr('viewBox', [0, 0, width, height]);

    this.zoom = d3.zoom()
      .scaleExtent([0.1, 5])
      .on('zoom', (event) => {
        this.g.attr('transform', event.transform);
      });

    this.svg.call(this.zoom);

    this.g = this.svg.append('g');

    this.edgesG = this.g.append('g').attr('class', 'edges');
    this.nodesG = this.g.append('g').attr('class', 'nodes');
  }

  setupEvents() {
    document.getElementById('searchInput').addEventListener('input',
      this.debounce((e) => this.handleSearch(e.target.value), 300)
    );

    document.getElementById('nlQueryBtn').addEventListener('click',
      () => this.handleNLQuery()
    );

    document.getElementById('nlQueryInput').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.handleNLQuery();
    });

    document.querySelectorAll('.suggestion').forEach(el => {
      el.addEventListener('click', () => {
        document.getElementById('nlQueryInput').value = el.dataset.query;
        this.handleNLQuery();
      });
    });

    document.getElementById('depthSelect').addEventListener('change', (e) => {
      if (this.selectedNode) {
        this.loadSubgraph(this.selectedNode.id, parseInt(e.target.value));
      }
    });

    document.getElementById('nodeSizeSlider').addEventListener('input', (e) => {
      this.nodeSize = parseInt(e.target.value);
      this.updateNodeSizes();
    });

    document.getElementById('showLabels').addEventListener('change', (e) => {
      this.showLabels = e.target.checked;
      this.updateLabelVisibility();
    });

    document.getElementById('resetViewBtn').addEventListener('click',
      () => this.resetView()
    );

    document.getElementById('fitViewBtn').addEventListener('click',
      () => this.fitView()
    );

    document.getElementById('zoomInBtn').addEventListener('click',
      () => this.zoomIn()
    );

    document.getElementById('zoomOutBtn').addEventListener('click',
      () => this.zoomOut()
    );

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
    });

    document.getElementById('closeAnswerBtn').addEventListener('click',
      () => this.hideAnswerPanel()
    );

    document.getElementById('createVersionBtn').addEventListener('click',
      () => this.createVersion()
    );

    document.getElementById('settingsBtn').addEventListener('click',
      () => this.showSettings()
    );

    window.addEventListener('resize', () => {
      this.handleResize();
    });
  }

  async loadStats() {
    try {
      const res = await fetch(`${this.apiBase}/stats`);
      const data = await res.json();
      if (data.success) {
        document.getElementById('nodeCount').textContent = data.data.nodeCount;
        document.getElementById('edgeCount').textContent = data.data.edgeCount;
        document.getElementById('versionCount').textContent = data.data.versionCount;
      }
    } catch (e) {
      console.error('Failed to load stats:', e);
    }
  }

  async loadVersions() {
    try {
      const res = await fetch(`${this.apiBase}/versions`);
      const data = await res.json();
      if (data.success) {
        this.renderVersions(data.data);
      }
    } catch (e) {
      console.error('Failed to load versions:', e);
    }
  }

  renderVersions(versions) {
    const container = document.getElementById('versionList');

    if (versions.length === 0) {
      container.innerHTML = '<p class="empty">暂无版本</p>';
      return;
    }

    container.innerHTML = versions.map(v => `
      <div class="version-item" data-version="${v.versionNumber}">
        <div class="version-number">版本 ${v.versionNumber}</div>
        <div class="version-desc">${v.description || '无描述'}</div>
        <div class="version-time">${this.formatDate(v.timestamp)}</div>
        <div style="margin-top: 8px;">
          <button class="btn btn-secondary btn-sm" onclick="app.rollbackVersion(${v.versionNumber})">回滚</button>
          <button class="btn btn-secondary btn-sm" onclick="app.diffVersion(${v.versionNumber})">对比</button>
        </div>
      </div>
    `).join('');
  }

  async loadInitialGraph() {
    try {
      const res = await fetch(`${this.apiBase}/nodes/search?q=&limit=50`);
      const data = await res.json();

      if (data.success && data.data.length > 0) {
        const nodeIds = data.data.slice(0, 10).map(n => n.id);
        this.loadSubgraph(nodeIds, 1);
      }
    } catch (e) {
      console.error('Failed to load initial graph:', e);
    }
  }

  async loadSubgraph(nodeIds, depth = 2) {
    const ids = Array.isArray(nodeIds) ? nodeIds : [nodeIds];
    const params = new URLSearchParams();
    ids.forEach(id => params.append('nodeIds', id));
    params.set('depth', depth);

    try {
      const res = await fetch(`${this.apiBase}/subgraph?${params.toString()}`);
      const data = await res.json();

      if (data.success) {
        this.currentGraph = data.data;
        this.renderGraph();
        this.updateGraphInfo();
      }
    } catch (e) {
      console.error('Failed to load subgraph:', e);
    }
  }

  renderGraph() {
    const { nodes, edges } = this.currentGraph;

    if (!nodes || nodes.length === 0) {
      this.nodesG.selectAll('*').remove();
      this.edgesG.selectAll('*').remove();
      return;
    }

    if (this.simulation) {
      this.simulation.stop();
    }

    const width = document.getElementById('graphSvg').clientWidth;
    const height = document.getElementById('graphSvg').clientHeight;

    const processedNodes = nodes.map(n => ({
      ...n,
      x: n.x || width / 2 + (Math.random() - 0.5) * 200,
      y: n.y || height / 2 + (Math.random() - 0.5) * 200
    }));

    const processedEdges = edges.map(e => ({
      ...e,
      source: e.source,
      target: e.target
    }));

    this.simulation = d3.forceSimulation(processedNodes)
      .force('link', d3.forceLink(processedEdges).id(d => d.id).distance(120))
      .force('charge', d3.forceManyBody().strength(-300))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide().radius(this.nodeSize + 10))
      .on('tick', () => this.ticked());

    this.renderEdges(processedEdges);
    this.renderNodes(processedNodes);

    setTimeout(() => {
      this.fitView();
    }, 500);
  }

  renderEdges(edges) {
    const selection = this.edgesG.selectAll('g.link')
      .data(edges, d => d.id);

    selection.exit().remove();

    const enter = selection.enter()
      .append('g')
      .attr('class', 'link');

    enter.append('line')
      .attr('stroke', '#999')
      .attr('stroke-opacity', 0.6)
      .attr('stroke-width', 1.5)
      .on('mouseover', (event, d) => this.showEdgeTooltip(event, d))
      .on('mouseout', () => this.hideTooltip())
      .on('click', (event, d) => this.selectEdge(d));

    enter.append('text')
      .attr('class', 'link-label')
      .attr('dy', -5)
      .text(d => d.label || '');

    selection.merge(enter)
      .classed('highlighted', d => this.highlightedEdges.has(d.id))
      .classed('evidence', d => this.evidenceEdges.has(d.id));
  }

  renderNodes(nodes) {
    const selection = this.nodesG.selectAll('g.node')
      .data(nodes, d => d.id);

    selection.exit().remove();

    const enter = selection.enter()
      .append('g')
      .attr('class', 'node')
      .call(this.drag())
      .on('mouseover', (event, d) => this.showNodeTooltip(event, d))
      .on('mouseout', () => this.hideTooltip())
      .on('click', (event, d) => this.selectNode(d));

    enter.append('circle')
      .attr('r', this.nodeSize)
      .attr('fill', d => this.getNodeColor(d))
      .attr('stroke', '#fff')
      .attr('stroke-width', 2);

    enter.append('text')
      .attr('dy', this.nodeSize + 14)
      .attr('text-anchor', 'middle')
      .attr('font-size', '12px')
      .text(d => d.label)
      .style('display', this.showLabels ? 'block' : 'none');

    selection.merge(enter)
      .classed('highlighted', d => this.highlightedNodes.has(d.id))
      .classed('evidence', d => this.evidenceNodes.has(d.id));

    selection.merge(enter).select('circle')
      .attr('r', this.nodeSize)
      .attr('fill', d => this.getNodeColor(d));

    selection.merge(enter).select('text')
      .attr('dy', this.nodeSize + 14)
      .style('display', this.showLabels ? 'block' : 'none');
  }

  ticked() {
    this.edgesG.selectAll('g.link')
      .attr('transform', d => {
        const sx = d.source.x || 0;
        const sy = d.source.y || 0;
        return '';
      });

    this.edgesG.selectAll('line')
      .attr('x1', d => d.source.x || 0)
      .attr('y1', d => d.source.y || 0)
      .attr('x2', d => d.target.x || 0)
      .attr('y2', d => d.target.y || 0);

    this.edgesG.selectAll('text.link-label')
      .attr('x', d => ((d.source.x || 0) + (d.target.x || 0)) / 2)
      .attr('y', d => ((d.source.y || 0) + (d.target.y || 0)) / 2);

    this.nodesG.selectAll('g.node')
      .attr('transform', d => `translate(${d.x}, ${d.y})`);
  }

  drag() {
    const simulation = this.simulation;

    function dragstarted(event, d) {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    }

    function dragged(event, d) {
      d.fx = event.x;
      d.fy = event.y;
    }

    function dragended(event, d) {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    }

    return d3.drag()
      .on('start', dragstarted)
      .on('drag', dragged)
      .on('end', dragended);
  }

  getNodeColor(node) {
    const type = node.properties?.type || node.label || 'unknown';
    return this.colorScale(type);
  }

  async handleSearch(query) {
    const container = document.getElementById('searchResults');

    if (!query || query.length < 1) {
      container.innerHTML = '';
      return;
    }

    try {
      const res = await fetch(`${this.apiBase}/nodes/search?q=${encodeURIComponent(query)}&limit=20`);
      const data = await res.json();

      if (data.success) {
        this.renderSearchResults(data.data);
      }
    } catch (e) {
      console.error('Search failed:', e);
    }
  }

  renderSearchResults(nodes) {
    const container = document.getElementById('searchResults');

    if (nodes.length === 0) {
      container.innerHTML = '<p style="color:#999;font-size:12px;padding:8px;">无结果</p>';
      return;
    }

    container.innerHTML = nodes.slice(0, 10).map(n => `
      <div class="search-result-item" data-id="${n.id}">
        <span class="result-type" style="background:${this.getNodeColor(n)}">
          ${n.properties?.type || '节点'}
        </span>
        <span>${n.label}</span>
      </div>
    `).join('');

    container.querySelectorAll('.search-result-item').forEach(el => {
      el.addEventListener('click', () => {
        const nodeId = el.dataset.id;
        const node = nodes.find(n => n.id === nodeId);
        if (node) {
          this.loadSubgraph([nodeId], parseInt(document.getElementById('depthSelect').value));
          this.selectNode(node);
        }
      });
    });
  }

  async handleNLQuery() {
    const query = document.getElementById('nlQueryInput').value.trim();
    if (!query) return;

    const depth = parseInt(document.getElementById('depthSelect').value);

    try {
      const res = await fetch(`${this.apiBase}/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, depth })
      });

      const data = await res.json();

      if (data.success) {
        const result = data.data;
        this.currentGraph = result.subgraph;
        this.renderGraph();
        this.updateGraphInfo();

        this.highlightedNodes = new Set(result.path?.nodes || []);
        this.highlightedEdges = new Set(result.path?.edges || []);

        this.showAnswerPanel(result.answer, result.evidence);
        this.showEvidence(result.evidence);
      }
    } catch (e) {
      console.error('Query failed:', e);
    }
  }

  selectNode(node) {
    this.selectedNode = node;
    this.renderNodeDetails(node);
    this.switchTab('details');

    this.highlightedNodes.clear();
    this.highlightedEdges.clear();
    this.highlightedNodes.add(node.id);

    this.nodesG.selectAll('g.node')
      .classed('highlighted', d => this.highlightedNodes.has(d.id));
  }

  selectEdge(edge) {
    console.log('Edge selected:', edge);
  }

  renderNodeDetails(node) {
    const container = document.getElementById('nodeDetails');
    const type = node.properties?.type || '未知';

    container.classList.remove('empty');
    container.innerHTML = `
      <div class="detail-section">
        <div class="detail-title">${node.label}</div>
        <span class="detail-type" style="background:${this.getNodeColor(node)}">${type}</span>
      </div>

      <div class="detail-section">
        <h4>属性</h4>
        <div class="detail-properties">
          ${this.renderProperties(node.properties)}
        </div>
      </div>

      <div class="detail-section">
        <h4>别名</h4>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${(node.aliases?.length > 0 ? node.aliases : ['无']).map(a =>
            `<span style="padding:3px 8px;background:#f0f0f0;border-radius:4px;font-size:11px;">${a}</span>`
          ).join('')}
        </div>
      </div>

      <div class="detail-section">
        <h4>权限</h4>
        <div class="detail-properties">
          <div class="detail-property">
            <span class="prop-key">部门</span>
            <span class="prop-value">${node.department || '默认'}</span>
          </div>
          <div class="detail-property">
            <span class="prop-key">密级</span>
            <span class="prop-value">${node.securityLevel || 'public'}</span>
          </div>
        </div>
      </div>

      <div class="detail-meta">
        <div>ID: ${node.id}</div>
        <div>版本: ${node.version || 1}</div>
        <div>创建时间: ${this.formatDate(node.createdAt)}</div>
        <div>更新时间: ${this.formatDate(node.updatedAt)}</div>
      </div>

      <div style="margin-top:16px;">
        <button class="btn btn-secondary btn-sm" onclick="app.expandNode('${node.id}')">展开节点</button>
        <button class="btn btn-secondary btn-sm" onclick="app.loadSubgraph(['${node.id}'], parseInt(document.getElementById('depthSelect').value))">查看子图</button>
      </div>
    `;
  }

  renderProperties(properties) {
    if (!properties || Object.keys(properties).length === 0) {
      return '<p style="color:#999;font-size:12px;">无属性</p>';
    }

    return Object.entries(properties).map(([key, value]) => `
      <div class="detail-property">
        <span class="prop-key">${key}</span>
        <span class="prop-value">${value}</span>
      </div>
    `).join('');
  }

  async expandNode(nodeId) {
    const depth = parseInt(document.getElementById('depthSelect').value);
    this.loadSubgraph([nodeId], depth);
  }

  showNodeTooltip(event, d) {
    const tooltip = document.getElementById('tooltip');
    const type = d.properties?.type || '节点';

    tooltip.innerHTML = `
      <div style="font-weight:600;margin-bottom:4px;">${d.label}</div>
      <div style="opacity:0.8;font-size:11px;">类型: ${type}</div>
      <div style="opacity:0.8;font-size:11px;">ID: ${d.id}</div>
    `;

    const rect = document.getElementById('graphSvg').getBoundingClientRect();
    tooltip.style.left = (event.clientX - rect.left + 10) + 'px';
    tooltip.style.top = (event.clientY - rect.top + 10) + 'px';
    tooltip.classList.add('visible');
  }

  showEdgeTooltip(event, d) {
    const tooltip = document.getElementById('tooltip');
    tooltip.innerHTML = `
      <div style="font-weight:600;margin-bottom:4px;">${d.label || '关系'}</div>
      <div style="opacity:0.8;font-size:11px;">置信度: ${(d.confidence || 0).toFixed(2)}</div>
    `;

    const rect = document.getElementById('graphSvg').getBoundingClientRect();
    tooltip.style.left = (event.clientX - rect.left + 10) + 'px';
    tooltip.style.top = (event.clientY - rect.top + 10) + 'px';
    tooltip.classList.add('visible');
  }

  hideTooltip() {
    document.getElementById('tooltip').classList.remove('visible');
  }

  showAnswerPanel(answer, evidence) {
    const panel = document.getElementById('answerPanel');
    document.getElementById('answerText').textContent = answer.text;
    document.getElementById('answerConfidence').textContent = `置信度: ${(answer.confidence * 100).toFixed(0)}%`;
    document.getElementById('answerEntities').textContent = `相关实体: ${answer.nodeCount || 0}个`;

    panel.classList.remove('hidden');
  }

  hideAnswerPanel() {
    document.getElementById('answerPanel').classList.add('hidden');
  }

  showEvidence(evidence) {
    const panel = document.getElementById('evidencePanel');

    const allEvidence = [];
    if (evidence?.nodes) {
      for (const n of evidence.nodes) {
        for (const ev of n.evidence) {
          allEvidence.push({
            type: '实体',
            entity: n.nodeLabel,
            ...ev
          });
        }
      }
    }
    if (evidence?.edges) {
      for (const e of evidence.edges) {
        for (const ev of e.evidence) {
          allEvidence.push({
            type: '关系',
            entity: e.edgeLabel,
            ...ev
          });
        }
      }
    }

    if (allEvidence.length === 0) {
      panel.innerHTML = '<p class="empty">暂无证据</p>';
      panel.classList.add('empty');
      return;
    }

    panel.classList.remove('empty');
    panel.innerHTML = allEvidence.slice(0, 10).map(ev => `
      <div class="evidence-item">
        <div class="evidence-snippet">
          <strong>[${ev.type}]</strong> ${ev.entity}: ${ev.snippet || ev.documentId}
        </div>
        <div class="evidence-meta">
          文档: ${ev.documentId} | 置信度: ${(ev.confidence || 0).toFixed(2)}
        </div>
      </div>
    `).join('');
  }

  updateGraphInfo() {
    const { nodes, edges } = this.currentGraph;
    document.getElementById('graphInfo').textContent =
      `${nodes.length} 个节点, ${edges.length} 条关系`;
  }

  updateNodeSizes() {
    this.nodesG.selectAll('circle')
      .attr('r', this.nodeSize);

    this.nodesG.selectAll('text')
      .attr('dy', this.nodeSize + 14);
  }

  updateLabelVisibility() {
    this.nodesG.selectAll('text')
      .style('display', this.showLabels ? 'block' : 'none');
  }

  resetView() {
    const width = document.getElementById('graphSvg').clientWidth;
    const height = document.getElementById('graphSvg').clientHeight;

    this.svg.transition()
      .duration(500)
      .call(this.zoom.transform, d3.zoomIdentity);
  }

  fitView() {
    const bounds = this.g.node().getBBox();
    const width = document.getElementById('graphSvg').clientWidth;
    const height = document.getElementById('graphSvg').clientHeight;

    const fullWidth = width;
    const fullHeight = height;
    const widthScale = fullWidth / bounds.width;
    const heightScale = fullHeight / bounds.height;
    const scale = Math.min(widthScale, heightScale) * 0.9;

    const translateX = (fullWidth - bounds.x * scale - bounds.width * scale / 2) - fullWidth / 2 + fullWidth / 2;
    const translateY = (fullHeight - bounds.y * scale - bounds.height * scale / 2) - fullHeight / 2 + fullHeight / 2;

    const transform = d3.zoomIdentity
      .translate(width / 2 - (bounds.x + bounds.width / 2) * scale, height / 2 - (bounds.y + bounds.height / 2) * scale)
      .scale(scale);

    this.svg.transition()
      .duration(750)
      .call(this.zoom.transform, transform);
  }

  zoomIn() {
    this.svg.transition().call(this.zoom.scaleBy, 1.2);
  }

  zoomOut() {
    this.svg.transition().call(this.zoom.scaleBy, 0.8);
  }

  switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.toggle('active', content.id === `tab-${tabName}`);
    });

    if (tabName === 'audit') {
      this.loadAuditLogs();
    }
  }

  async loadAuditLogs() {
    try {
      const res = await fetch(`${this.apiBase}/audit?limit=20`);
      const data = await res.json();

      const panel = document.getElementById('auditPanel');
      if (data.success && Array.isArray(data.data)) {
        panel.classList.remove('empty');
        panel.innerHTML = data.data.slice(0, 20).map(log => `
          <div class="audit-item">
            <div class="audit-action">${log.action}</div>
            <div class="audit-time">${this.formatDate(log.timestamp)}</div>
            <div class="audit-details">
              用户: ${log.userId} | 资源: ${log.resourceType}/${log.resourceId || '-'}
            </div>
          </div>
        `).join('');
      } else {
        panel.classList.add('empty');
        panel.innerHTML = '<p>暂无审计日志</p>';
      }
    } catch (e) {
      console.error('Failed to load audit logs:', e);
    }
  }

  async createVersion() {
    const description = prompt('请输入版本描述：', '');
    if (description === null) return;

    try {
      const res = await fetch(`${this.apiBase}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description })
      });

      const data = await res.json();
      if (data.success) {
        alert('版本创建成功！');
        this.loadVersions();
        this.loadStats();
      }
    } catch (e) {
      console.error('Create version failed:', e);
      alert('创建版本失败');
    }
  }

  async rollbackVersion(versionNumber) {
    if (!confirm(`确定要回滚到版本 ${versionNumber} 吗？`)) return;

    try {
      const res = await fetch(`${this.apiBase}/versions/${versionNumber}/rollback`, {
        method: 'POST'
      });

      const data = await res.json();
      if (data.success) {
        alert('回滚成功！');
        this.loadVersions();
        this.loadStats();
        this.loadInitialGraph();
      }
    } catch (e) {
      console.error('Rollback failed:', e);
      alert('回滚失败');
    }
  }

  async diffVersion(versionNumber) {
    try {
      const res = await fetch(`${this.apiBase}/versions/diff/${versionNumber}/0`);
      const data = await res.json();
      if (data.success) {
        alert(`差异：新增 ${data.data.summary.nodesAdded} 节点, 删除 ${data.data.summary.nodesRemoved} 节点, 修改 ${data.data.summary.nodesModified} 节点`);
      }
    } catch (e) {
      console.error('Diff failed:', e);
    }
  }

  showSettings() {
    alert('设置功能开发中...');
  }

  handleResize() {
    const width = document.getElementById('graphSvg').clientWidth;
    const height = document.getElementById('graphSvg').clientHeight;

    this.svg
      .attr('viewBox', [0, 0, width, height]);
  }

  formatDate(dateStr) {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    return date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  debounce(fn, delay) {
    let timer = null;
    return function(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }
}

let app;
document.addEventListener('DOMContentLoaded', () => {
  app = new KnowledgeGraphApp();
});
