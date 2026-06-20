class NLQueryParser {
  constructor() {
    this.name = 'nl_query_parser';
    this.queryPatterns = [
      {
        pattern: /(什么是|什么叫|介绍|说明|关于).*(的|)(.*)/,
        type: 'definition',
        handler: this._handleDefinitionQuery.bind(this)
      },
      {
        pattern: /(谁|哪些|谁是)(.*)/,
        type: 'entity_query',
        handler: this._handleWhoQuery.bind(this)
      },
      {
        pattern: /(哪里|什么地方|位于)/,
        type: 'location_query',
        handler: this._handleLocationQuery.bind(this)
      },
      {
        pattern: /(什么时候|何时|哪一年|哪年)/,
        type: 'temporal_query',
        handler: this._handleTemporalQuery.bind(this)
      },
      {
        pattern: /(关系|关联|联系|有关系|之间)/,
        type: 'relation_query',
        handler: this._handleRelationQuery.bind(this)
      },
      {
        pattern: /(路径|怎么到达|怎么去|从.*到)/,
        type: 'path_query',
        handler: this._handlePathQuery.bind(this)
      },
      {
        pattern: /(列出|显示|展示|查看|查找|搜索)/,
        type: 'exploration',
        handler: this._handleExplorationQuery.bind(this)
      }
    ];

    this.entityIndicators = {
      PERSON: ['谁', '人', '人物', '人名', '姓名', '先生', '女士', '教授', '博士'],
      ORGANIZATION: ['公司', '机构', '组织', '集团', '大学', '研究院', '公司名称'],
      LOCATION: ['哪里', '地方', '位置', '地点', '城市', '国家', '地区'],
      DATE: ['什么时候', '时间', '日期', '哪年', '哪月', '哪天'],
      EVENT: ['事件', '事情', '会议', '活动'],
      CONCEPT: ['概念', '术语', '定义', '是什么']
    };
  }

  async parse(query, options = {}) {
    const result = {
      originalQuery: query,
      type: 'unknown',
      entities: [],
      relations: [],
      filters: [],
      keywords: [],
      depth: 2,
      confidence: 0.3
    };

    const keywords = this._extractKeywords(query);
    result.keywords = keywords;

    let bestMatch = null;
    let bestConfidence = 0;

    for (const patternInfo of this.queryPatterns) {
      if (patternInfo.pattern.test(query)) {
        const match = patternInfo.handler(query, options);
        if (match && match.confidence > bestConfidence) {
          bestConfidence = match.confidence;
          bestMatch = match;
        }
      }
    }

    if (bestMatch) {
      Object.assign(result, bestMatch);
    } else {
      result.type = 'keyword_search';
      result.entities = keywords.map(k => ({ name: k, type: 'unknown' }));
    }

    const namedEntities = this._extractNamedEntities(query);
    result.entities.push(...namedEntities);

    result.filters = this._extractFilters(query);

    return result;
  }

  _extractKeywords(query) {
    const stopWords = new Set(['的', '是', '在', '和', '与', '或', '什么', '怎么', '为什么', '哪里',
      '谁', '哪些', '那个', '这个', '哪些', '了', '吗', '呢', '啊', '吧',
      'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
      'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
      'should', 'may', 'might', 'can', 'shall']);

    const words = query.match(/[\u4e00-\u9fa5A-Za-z0-9]+/g) || [];
    return words.filter(w => !stopWords.has(w.toLowerCase()) && w.length > 1);
  }

  _extractNamedEntities(query) {
    const entities = [];

    const personPattern = /[\u4e00-\u9fa5]{2,4}(?:先生|女士|教授|博士|经理|总监|总经理|董事长)/g;
    let match;
    while ((match = personPattern.exec(query)) !== null) {
      const name = match[0].replace(/(先生|女士|教授|博士|经理|总监|总经理|董事长)$/, '');
      entities.push({
        name,
        type: 'PERSON',
        confidence: 0.8
      });
    }

    const orgPattern = /[\u4e00-\u9fa5A-Za-z0-9]+(?:公司|集团|有限公司|研究院|大学|学院|中心|协会|委员会)/g;
    while ((match = orgPattern.exec(query)) !== null) {
      entities.push({
        name: match[0],
        type: 'ORGANIZATION',
        confidence: 0.75
      });
    }

    const datePatterns = [
      /\d{4}年\d{1,2}月\d{1,2}日/g,
      /\d{4}-\d{1,2}-\d{1,2}/g,
      /\d{4}年/g
    ];
    for (const pattern of datePatterns) {
      while ((match = pattern.exec(query)) !== null) {
        entities.push({
          name: match[0],
          type: 'DATE',
          confidence: 0.9
        });
      }
    }

    return entities;
  }

  _extractFilters(query) {
    const filters = [];

    if (/最新的/g.test(query)) {
      filters.push({ type: 'time_range', operator: 'latest' });
    }

    if (/所有的|全部的|所有/g.test(query)) {
      filters.push({ type: 'scope', value: 'all' });
    }

    return filters;
  }

  _handleDefinitionQuery(query, options) {
    const entities = [];
    const subjectMatch = query.match(/(什么是|什么叫|介绍|说明|关于)(.+?)(的|$)/);
    
    if (subjectMatch && subjectMatch[2]) {
      entities.push({
        name: subjectMatch[2].trim(),
        type: 'CONCEPT'
      });
    }

    return {
      type: 'definition',
      entities,
      depth: 1,
      confidence: 0.7
    };
  }

  _handleWhoQuery(query, options) {
    return {
      type: 'entity_query',
      targetType: 'PERSON',
      depth: 2,
      confidence: 0.6
    };
  }

  _handleLocationQuery(query, options) {
    return {
      type: 'location_query',
      targetType: 'LOCATION',
      depth: 2,
      confidence: 0.6
    };
  }

  _handleTemporalQuery(query, options) {
    return {
      type: 'temporal_query',
      targetType: 'DATE',
      depth: 2,
      confidence: 0.6
    };
  }

  _handleRelationQuery(query, options) {
    return {
      type: 'relation_query',
      depth: 2,
      confidence: 0.65
    };
  }

  _handlePathQuery(query, options) {
    return {
      type: 'path_query',
      depth: 5,
      confidence: 0.7
    };
  }

  _handleExplorationQuery(query, options) {
    return {
      type: 'exploration',
      depth: 2,
      confidence: 0.5
    };
  }
}

class AnswerPathHighlighter {
  constructor() {
    this.name = 'answer_path_highlighter';
  }

  highlightAnswer(graphData, answerPath, options = {}) {
    const { nodes: nodePath, edgePath } = answerPath;

    const highlightedNodes = new Set(nodesPath);
    const highlightedEdges = new Set(edgePath);

    return {
      nodes: graphData.nodes.map(node => ({
        ...node,
        highlighted: highlightedNodes.has(node.id),
        highlightStyle: this._getNodeHighlightStyle(node, highlightedNodes.has(node.id), options)
      })),
      edges: graphData.edges.map(edge => ({
        ...edge,
        highlighted: highlightedEdges.has(edge.id),
        highlightStyle: this._getEdgeHighlightStyle(edge, highlightedEdges.has(edge.id), options)
      }))
    };
  }

  highlightEvidence(graphData, evidenceNodes, evidenceEdges, options = {}) {
    const evidenceNodeSet = new Set(evidenceNodes);
    const evidenceEdgeSet = new Set(evidenceEdges);

    return {
      nodes: graphData.nodes.map(node => ({
        ...node,
        evidence: evidenceNodeSet.has(node.id),
        evidenceStyle: this._getNodeEvidenceStyle(node, evidenceNodeSet.has(node.id), options)
      })),
      edges: graphData.edges.map(edge => ({
        ...edge,
        evidence: evidenceEdgeSet.has(edge.id),
        evidenceStyle: this._getEdgeEvidenceStyle(edge, evidenceEdgeSet.has(edge.id), options)
      }))
    };
  }

  buildAnswerWithPath(query, answer, subgraph, path) {
    const answerNodes = [...path.nodes || []];
    const answerEdges = [...path.edges || []];

    const evidencePassages = [];
    for (const nodeId of answerNodes) {
      const node = subgraph.nodes.find(n => n.id === nodeId);
      if (node && node.evidence) {
        for (const ev of node.evidence.slice(0, 2)) {
          evidencePassages.push({
            type: 'node',
            entity: node.label,
            snippet: ev.snippet,
            documentId: ev.documentId,
            confidence: ev.confidence
          });
        }
      }
    }

    for (const edgeId of answerEdges) {
      const edge = subgraph.edges.find(e => e.id === edgeId);
      if (edge && edge.evidence) {
        for (const ev of edge.evidence.slice(0, 2)) {
          evidencePassages.push({
            type: 'relation',
            relation: edge.label,
            snippet: ev.snippet,
            documentId: ev.documentId,
            confidence: ev.confidence
          });
        }
      }
    }

    return {
      answer,
      path: {
        nodes: answerNodes,
        edges: answerEdges
      },
      evidence: evidencePassages,
      subgraph
    };
  }

  generateAnswerText(query, parsedQuery, subgraph, path) {
    const nodeLabels = path.nodes
      .map(id => {
        const node = subgraph.nodes.find(n => n.id === id);
        return node ? node.label : '';
      }).filter(Boolean);

    const edgeLabels = path.edges
      .map(id => {
        const edge = subgraph.edges.find(e => e.id === id);
        return edge ? edge.label : '';
      }).filter(Boolean);

    let text = '';

    if (nodeLabels.length > 0 && edgeLabels.length > 0) {
      text = `根据查询，找到 ${nodeLabels.length} 个相关实体：${nodeLabels.join('、')}。
涉及关系包括：${[...new Set(edgeLabels)].join('、')}。`;
    } else if (nodeLabels.length > 0) {
      text = `找到 ${nodeLabels.length} 个相关实体：${nodeLabels.join('、')}。`;
    } else {
      text = '未找到直接相关的信息。';
    }

    return {
      text,
      confidence: 0.6,
      type: 'path_based',
      nodeCount: nodeLabels.length,
      edgeCount: edgeLabels.length
    };
  }

  _getNodeHighlightStyle(node, highlighted, options) {
    if (highlighted) {
      return {
        color: options.highlightColor || '#1890ff',
        size: options.highlightSize || 1.2,
        borderWidth: options.highlightBorderWidth || 3
      };
    }
    return {
      color: options.normalColor || '#999',
      opacity: options.normalOpacity || 0.5
    };
  }

  _getEdgeHighlightStyle(edge, highlighted, options) {
    if (highlighted) {
      return {
        color: options.highlightColor || '#1890ff',
        width: options.highlightWidth || 3
      };
    }
    return {
      color: options.normalColor || '#ccc',
      opacity: options.normalOpacity || 0.3
    };
  }

  _getNodeEvidenceStyle(node, isEvidence, options) {
    if (isEvidence) {
      return {
        color: options.evidenceColor || '#52c41a',
        glow: true
      };
    }
    return {};
  }

  _getEdgeEvidenceStyle(edge, isEvidence, options) {
    if (isEvidence) {
      return {
        color: options.evidenceColor || '#52c41a',
        dashArray: null
      };
    }
    return {};
  }
}

module.exports = {
  NLQueryParser,
  AnswerPathHighlighter
};
