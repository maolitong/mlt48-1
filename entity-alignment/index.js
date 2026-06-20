const natural = require('natural');

class StringSimilarity {
  static levenshteinDistance(str1, str2) {
    const m = str1.length;
    const n = str2.length;
    const dp = Array(m + 1).fill(null).map(() => Array(n + 1).fill(0));

    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (str1[i - 1] === str2[j - 1]) {
          dp[i][j] = dp[i - 1][j - 1];
        } else {
          dp[i][j] = Math.min(
            dp[i - 1][j] + 1,
            dp[i][j - 1] + 1,
            dp[i - 1][j - 1] + 1
          );
        }
      }
    }

    return dp[m][n];
  }

  static levenshteinSimilarity(str1, str2) {
    if (str1 === str2) return 1.0;
    const maxLen = Math.max(str1.length, str2.length);
    if (maxLen === 0) return 1.0;
    const distance = this.levenshteinDistance(str1, str2);
    return 1 - distance / maxLen;
  }

  static jaccardSimilarity(set1, set2) {
    if (set1.size === 0 && set2.size === 0) return 1.0;
    const intersection = new Set([...set1].filter(x => set2.has(x)));
    const union = new Set([...set1, ...set2]);
    return intersection.size / union.size;
  }

  static nGramSimilarity(str1, str2, n = 2) {
    const getNGrams = (str, n) => {
      const grams = new Set();
      for (let i = 0; i <= str.length - n; i++) {
        grams.add(str.substring(i, i + n));
      }
      return grams;
    };

    const grams1 = getNGrams(str1.toLowerCase(), n);
    const grams2 = getNGrams(str2.toLowerCase(), n);
    return this.jaccardSimilarity(grams1, grams2);
  }

  static chineseCharSimilarity(str1, str2) {
    const chars1 = new Set(str1.split(''));
    const chars2 = new Set(str2.split(''));
    return this.jaccardSimilarity(chars1, chars2);
  }

  static combinedSimilarity(str1, str2) {
    if (str1 === str2) return 1.0;

    const levSim = this.levenshteinSimilarity(str1.toLowerCase(), str2.toLowerCase());
    const ngramSim = this.nGramSimilarity(str1, str2, 2);
    const charSim = this.chineseCharSimilarity(str1, str2);

    return levSim * 0.3 + ngramSim * 0.4 + charSim * 0.3;
  }
}

class NameAlignmentStrategy {
  constructor(threshold = 0.8) {
    this.threshold = threshold;
    this.name = 'name_alignment';
  }

  calculateScore(entity1, entity2) {
    const name1 = entity1.label || entity1.text || '';
    const name2 = entity2.label || entity2.text || '';

    if (!name1 || !name2) return 0;

    let maxScore = StringSimilarity.combinedSimilarity(name1, name2);

    const aliases1 = entity1.aliases || [];
    const aliases2 = entity2.aliases || [];

    for (const alias1 of [name1, ...aliases1]) {
      for (const alias2 of [name2, ...aliases2]) {
        const score = StringSimilarity.combinedSimilarity(alias1, alias2);
        maxScore = Math.max(maxScore, score);
      }
    }

    return maxScore >= this.threshold ? maxScore : 0;
  }
}

class PropertyAlignmentStrategy {
  constructor(threshold = 0.6) {
    this.threshold = threshold;
    this.name = 'property_alignment';
    this.importantProperties = ['name', 'title', 'description', 'type', 'category', 'id', 'code'];
  }

  calculateScore(entity1, entity2) {
    const props1 = entity1.properties || {};
    const props2 = entity2.properties || {};

    const keys1 = Object.keys(props1);
    const keys2 = Object.keys(props2);

    if (keys1.length === 0 || keys2.length === 0) return 0;

    let totalScore = 0;
    let matchedProperties = 0;

    for (const key of this.importantProperties) {
      if (props1[key] !== undefined && props2[key] !== undefined) {
        const val1 = String(props1[key]);
        const val2 = String(props2[key]);

        if (val1 === val2) {
          totalScore += 1.0;
        } else {
          totalScore += StringSimilarity.combinedSimilarity(val1, val2);
        }
        matchedProperties++;
      }
    }

    if (matchedProperties === 0) return 0;

    const score = totalScore / matchedProperties;
    return score >= this.threshold ? score : 0;
  }
}

class TypeAlignmentStrategy {
  constructor() {
    this.name = 'type_alignment';
    this.typeHierarchy = {
      PERSON: ['PERSON', 'PEOPLE', 'INDIVIDUAL'],
      ORGANIZATION: ['ORGANIZATION', 'ORG', 'COMPANY', 'INSTITUTION'],
      LOCATION: ['LOCATION', 'PLACE', 'GPE', 'CITY', 'COUNTRY'],
      EVENT: ['EVENT', 'INCIDENT', 'OCCURRENCE'],
      CONCEPT: ['CONCEPT', 'IDEA', 'NOTION'],
      DATE: ['DATE', 'TIME', 'TEMPORAL']
    };
  }

  calculateScore(entity1, entity2) {
    const type1 = (entity1.type || entity1.label || '').toUpperCase();
    const type2 = (entity2.type || entity2.label || '').toUpperCase();

    if (!type1 || !type2) return 0.5;

    if (type1 === type2) return 1.0;

    for (const category of Object.values(this.typeHierarchy)) {
      const has1 = category.some(t => type1.includes(t) || t.includes(type1));
      const has2 = category.some(t => type2.includes(t) || t.includes(type2));
      if (has1 && has2) return 0.8;
    }

    return 0;
  }
}

class ContextAlignmentStrategy {
  constructor(graphStore, threshold = 0.5) {
    this.graphStore = graphStore;
    this.threshold = threshold;
    this.name = 'context_alignment';
  }

  calculateScore(entity1, entity2) {
    const neighbors1 = this._getNeighborLabels(entity1.id);
    const neighbors2 = this._getNeighborLabels(entity2.id);

    if (neighbors1.size === 0 || neighbors2.size === 0) return 0;

    const intersection = new Set([...neighbors1].filter(x => neighbors2.has(x)));
    const union = new Set([...neighbors1, ...neighbors2]);

    const jaccard = intersection.size / union.size;
    return jaccard >= this.threshold ? jaccard : 0;
  }

  _getNeighborLabels(nodeId) {
    const labels = new Set();
    const neighbors = this.graphStore.getNeighbors(nodeId);

    for (const neighborId of neighbors) {
      const node = this.graphStore.getNode(neighborId);
      if (node) {
        labels.add(node.label);
      }
    }

    return labels;
  }
}

class ConflictResolver {
  constructor() {
    this.strategies = {
      latest_timestamp: this._resolveByTimestamp.bind(this),
      highest_confidence: this._resolveByConfidence.bind(this),
      source_priority: this._resolveBySourcePriority.bind(this),
      merge: this._resolveByMerge.bind(this),
      manual: this._resolveManual.bind(this)
    };
  }

  resolve(conflict, strategy = 'merge', options = {}) {
    const resolver = this.strategies[strategy] || this.strategies.merge;
    return resolver(conflict, options);
  }

  _resolveByTimestamp(conflict) {
    const sorted = [...conflict.entities].sort((a, b) => {
      const timeA = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const timeB = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return timeB - timeA;
    });

    return {
      winner: sorted[0],
      merged: sorted[0],
      strategy: 'latest_timestamp',
      confidence: 0.7
    };
  }

  _resolveByConfidence(conflict) {
    const sorted = [...conflict.entities].sort((a, b) => {
      const confA = a.confidence || 0.5;
      const confB = b.confidence || 0.5;
      return confB - confA;
    });

    return {
      winner: sorted[0],
      merged: sorted[0],
      strategy: 'highest_confidence',
      confidence: 0.8
    };
  }

  _resolveBySourcePriority(conflict, options = {}) {
    const sourcePriority = options.sourcePriority || ['manual', 'curated', 'verified', 'extracted', 'auto'];

    const sorted = [...conflict.entities].sort((a, b) => {
      const idxA = sourcePriority.indexOf(a.source || 'extracted');
      const idxB = sourcePriority.indexOf(b.source || 'extracted');
      const rankA = idxA === -1 ? sourcePriority.length : idxA;
      const rankB = idxB === -1 ? sourcePriority.length : idxB;
      return rankA - rankB;
    });

    return {
      winner: sorted[0],
      merged: sorted[0],
      strategy: 'source_priority',
      confidence: 0.75
    };
  }

  _resolveByMerge(conflict) {
    if (conflict.entities.length === 0) return null;

    const base = { ...conflict.entities[0] };
    base.properties = { ...(base.properties || {}) };
    base.aliases = [...(base.aliases || [])];
    base.evidence = [...(base.evidence || [])];
    base.sources = [base.source].filter(Boolean);

    for (let i = 1; i < conflict.entities.length; i++) {
      const entity = conflict.entities[i];

      base.properties = { ...base.properties, ...(entity.properties || {}) };

      if (entity.label && entity.label !== base.label) {
        if (!base.aliases.includes(entity.label)) {
          base.aliases.push(entity.label);
        }
      }

      if (entity.aliases) {
        for (const alias of entity.aliases) {
          if (!base.aliases.includes(alias)) {
            base.aliases.push(alias);
          }
        }
      }

      if (entity.evidence) {
        base.evidence.push(...entity.evidence);
      }

      if (entity.source && !base.sources.includes(entity.source)) {
        base.sources.push(entity.source);
      }

      base.confidence = Math.max(base.confidence || 0, entity.confidence || 0);
    }

    base.version = Math.max(...conflict.entities.map(e => e.version || 1));
    base.mergedFrom = conflict.entities.map(e => e.id);

    return {
      winner: base,
      merged: base,
      strategy: 'merge',
      confidence: 0.85
    };
  }

  _resolveManual(conflict, options = {}) {
    const selectedId = options.selectedId;
    const selected = conflict.entities.find(e => e.id === selectedId);

    return {
      winner: selected || conflict.entities[0],
      merged: selected || conflict.entities[0],
      strategy: 'manual',
      confidence: 1.0,
      manualSelection: true
    };
  }

  detectPropertyConflicts(entity1, entity2) {
    const conflicts = [];
    const allKeys = new Set([
      ...Object.keys(entity1.properties || {}),
      ...Object.keys(entity2.properties || {})
    ]);

    for (const key of allKeys) {
      const val1 = entity1.properties?.[key];
      const val2 = entity2.properties?.[key];

      if (val1 !== undefined && val2 !== undefined && val1 !== val2) {
        conflicts.push({
          property: key,
          value1: val1,
          value2: val2,
          source1: entity1.source,
          source2: entity2.source
        });
      }
    }

    return conflicts;
  }
}

class EntityAlignmentEngine {
  constructor(graphStore, options = {}) {
    this.graphStore = graphStore;
    this.options = {
      overallThreshold: options.overallThreshold || 0.7,
      strategies: options.strategies || ['name', 'type', 'property'],
      weights: options.weights || {
        name: 0.4,
        type: 0.2,
        property: 0.3,
        context: 0.1
      },
      batchSize: options.batchSize || 100
    };

    this.strategies = {};
    this.conflictResolver = new ConflictResolver();
    this._initializeStrategies();
  }

  _initializeStrategies() {
    this.strategies.name = new NameAlignmentStrategy();
    this.strategies.type = new TypeAlignmentStrategy();
    this.strategies.property = new PropertyAlignmentStrategy();
    this.strategies.context = new ContextAlignmentStrategy(this.graphStore);
  }

  alignEntity(newEntity, candidates = null) {
    if (!candidates) {
      candidates = this._findCandidates(newEntity);
    }

    const alignments = [];

    for (const candidate of candidates) {
      const score = this._calculateOverallScore(newEntity, candidate);
      if (score >= this.options.overallThreshold) {
        alignments.push({
          entity: candidate,
          score,
          scores: this._calculateIndividualScores(newEntity, candidate)
        });
      }
    }

    alignments.sort((a, b) => b.score - a.score);

    return {
      entity: newEntity,
      alignments,
      bestMatch: alignments[0] || null,
      isNew: alignments.length === 0
    };
  }

  alignBatch(newEntities) {
    const results = [];
    const allExisting = this._getAllEntities();

    for (const newEntity of newEntities) {
      const result = this.alignEntity(newEntity, allExisting);
      results.push(result);
    }

    return results;
  }

  mergeEntity(newEntity, existingEntity, userId = 'system') {
    const conflict = {
      entities: [existingEntity.toJSON(), newEntity],
      type: 'entity_merge'
    };

    const resolution = this.conflictResolver.resolve(conflict, 'merge');
    const merged = resolution.merged;

    const updatedNode = this.graphStore.updateNode(existingEntity.id, {
      label: merged.label,
      properties: merged.properties,
      aliases: merged.aliases,
      evidence: merged.evidence
    }, userId);

    return {
      merged: updatedNode,
      resolution,
      originalIds: [existingEntity.id, newEntity.id]
    };
  }

  bulkAlignAndMerge(newEntities, userId = 'system') {
    const results = {
      merged: [],
      created: [],
      conflicts: []
    };

    const alignmentResults = this.alignBatch(newEntities);

    for (const result of alignmentResults) {
      if (result.bestMatch) {
        const existingNode = this.graphStore.getNode(result.bestMatch.entity.id);
        if (existingNode) {
          const mergeResult = this.mergeEntity(result.entity, existingNode, userId);
          results.merged.push(mergeResult);
        }
      } else {
        const newNode = this.graphStore.addNode(result.entity, userId);
        results.created.push(newNode);
      }
    }

    return results;
  }

  _findCandidates(entity) {
    const candidates = new Set();
    const label = entity.label || entity.text || '';

    const byLabel = this.graphStore.searchNodes(label, { limit: 20 });
    for (const node of byLabel) {
      candidates.add(node);
    }

    if (entity.aliases) {
      for (const alias of entity.aliases) {
        const byAlias = this.graphStore.findNodesByAlias(alias);
        for (const node of byAlias) {
          candidates.add(node);
        }
      }
    }

    if (entity.type) {
      const byType = this.graphStore.findNodesByLabel(entity.type);
      for (const node of byType.slice(0, 50)) {
        candidates.add(node);
      }
    }

    return Array.from(candidates);
  }

  _getAllEntities() {
    return this.graphStore.getAllNodes ?
      this.graphStore.getAllNodes() :
      Array.from(this.graphStore.nodes.values());
  }

  _calculateOverallScore(entity1, entity2) {
    const scores = this._calculateIndividualScores(entity1, entity2);
    let totalScore = 0;
    let totalWeight = 0;

    for (const strategy of this.options.strategies) {
      const weight = this.options.weights[strategy] || 0;
      if (weight > 0) {
        totalScore += (scores[strategy] || 0) * weight;
        totalWeight += weight;
      }
    }

    return totalWeight > 0 ? totalScore / totalWeight : 0;
  }

  _calculateIndividualScores(entity1, entity2) {
    const scores = {};

    for (const strategy of this.options.strategies) {
      if (this.strategies[strategy]) {
        scores[strategy] = this.strategies[strategy].calculateScore(entity1, entity2);
      }
    }

    return scores;
  }

  addCustomStrategy(name, strategy) {
    this.strategies[name] = strategy;
  }

  setWeights(weights) {
    this.options.weights = { ...this.options.weights, ...weights };
  }
}

module.exports = {
  StringSimilarity,
  NameAlignmentStrategy,
  PropertyAlignmentStrategy,
  TypeAlignmentStrategy,
  ContextAlignmentStrategy,
  ConflictResolver,
  EntityAlignmentEngine
};
