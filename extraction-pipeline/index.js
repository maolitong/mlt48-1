const { ExtractionResult } = require('../core/data-models');
const natural = require('natural');
const tokenizer = new natural.WordTokenizer();

class DocumentParser {
  constructor() {
    this.supportedFormats = ['txt', 'md', 'json'];
  }

  parse(documentId, content, format = 'txt') {
    if (!this.supportedFormats.includes(format)) {
      throw new Error(`Unsupported format: ${format}`);
    }

    const paragraphs = this._splitParagraphs(content);
    const sentences = this._splitSentences(content);

    return {
      documentId,
      content,
      paragraphs,
      sentences,
      wordCount: tokenizer.tokenize(content).length,
      parsedAt: new Date().toISOString()
    };
  }

  _splitParagraphs(content) {
    return content.split(/\n\s*\n/).filter(p => p.trim().length > 0);
  }

  _splitSentences(content) {
    const sentences = content.match(/[^.!?。！？]+[.!?。！？]+/g) || [content];
    return sentences.map(s => s.trim()).filter(s => s.length > 0);
  }
}

class EntityExtractor {
  constructor() {
    this.entityTypes = {
      PERSON: { patterns: [], keywords: [] },
      ORGANIZATION: { patterns: [], keywords: [] },
      LOCATION: { patterns: [], keywords: [] },
      DATE: { patterns: [], keywords: [] },
      EVENT: { patterns: [], keywords: [] },
      CONCEPT: { patterns: [], keywords: [] }
    };

    this.organizationSuffixes = ['公司', '集团', '有限公司', '研究院', '大学', '学院', '中心', '协会', '委员会', '部', '局', '厅'];
    this.locationSuffixes = ['省', '市', '县', '区', '镇', '乡', '村', '街道', '路', '街', '号'];
    this.datePatterns = [
      /\d{4}年\d{1,2}月\d{1,2}日/g,
      /\d{4}-\d{1,2}-\d{1,2}/g,
      /\d{4}\/\d{1,2}\/\d{1,2}/g,
      /\d{1,2}月\d{1,2}日/g,
      /[一二三四五六七八九十]+月/g
    ];
  }

  extract(parsedDoc) {
    const entities = [];
    const sentences = parsedDoc.sentences;
    const content = parsedDoc.content;

    const dateEntities = this._extractDates(content, sentences);
    entities.push(...dateEntities);

    const orgEntities = this._extractOrganizations(sentences);
    entities.push(...orgEntities);

    const personEntities = this._extractPersons(sentences);
    entities.push(...personEntities);

    const locationEntities = this._extractLocations(sentences);
    entities.push(...locationEntities);

    const conceptEntities = this._extractConcepts(sentences);
    entities.push(...conceptEntities);

    const uniqueEntities = this._deduplicateEntities(entities);

    return uniqueEntities.map((entity, index) => ({
      id: `ent_${Date.now()}_${index}`,
      text: entity.text,
      type: entity.type,
      confidence: entity.confidence,
      positions: entity.positions,
      properties: entity.properties || {}
    }));
  }

  _extractDates(content, sentences) {
    const dates = [];
    for (const pattern of this.datePatterns) {
      const matches = content.match(pattern);
      if (matches) {
        for (const match of matches) {
          dates.push({
            text: match,
            type: 'DATE',
            confidence: 0.9,
            positions: this._findPositions(content, match),
            properties: { dateStr: match }
          });
        }
      }
    }
    return dates;
  }

  _extractOrganizations(sentences) {
    const orgs = [];
    for (const sentence of sentences) {
      for (const suffix of this.organizationSuffixes) {
        const regex = new RegExp(`[\\u4e00-\\u9fa5A-Za-z0-9]+${suffix}`, 'g');
        const matches = sentence.match(regex);
        if (matches) {
          for (const match of matches) {
            if (match.length >= 3) {
              orgs.push({
                text: match,
                type: 'ORGANIZATION',
                confidence: 0.75,
                positions: [{ sentence }],
                properties: {}
              });
            }
          }
        }
      }
    }
    return orgs;
  }

  _extractPersons(sentences) {
    const persons = [];
    const personPatterns = [
      /([\u4e00-\u9fa5]{2,4})(同志|先生|女士|教授|博士|经理|总监|总经理)/g,
      /(?:董事长|CEO|CTO|总裁|创始人)(?:是|为|由|)([\u4e00-\u9fa5]{2,4})/g
    ];

    for (const sentence of sentences) {
      for (const pattern of personPatterns) {
        let match;
        while ((match = pattern.exec(sentence)) !== null) {
          const name = match[1];
          if (name && name.length >= 2 && name.length <= 4) {
            persons.push({
              text: name,
              type: 'PERSON',
              confidence: 0.7,
              positions: [{ sentence }],
              properties: {}
            });
          }
        }
      }
    }
    return persons;
  }

  _extractLocations(sentences) {
    const locations = [];
    for (const sentence of sentences) {
      for (const suffix of this.locationSuffixes) {
        const regex = new RegExp(`[\\u4e00-\\u9fa5]+${suffix}`, 'g');
        const matches = sentence.match(regex);
        if (matches) {
          for (const match of matches) {
            if (match.length >= 2 && match.length <= 20) {
              locations.push({
                text: match,
                type: 'LOCATION',
                confidence: 0.7,
                positions: [{ sentence }],
                properties: {}
              });
            }
          }
        }
      }
    }
    return locations;
  }

  _extractConcepts(sentences) {
    const concepts = [];
    const conceptPatterns = [
      /"([\u4e00-\u9fa5A-Za-z0-9]+)"/g,
      /《([\u4e00-\u9fa5A-Za-z0-9]+)》/g,
      /([\u4e00-\u9fa5]{2,6})系统/g,
      /([\u4e00-\u9fa5]{2,6})技术/g,
      /([\u4e00-\u9fa5]{2,6})项目/g
    ];

    for (const sentence of sentences) {
      for (const pattern of conceptPatterns) {
        let match;
        while ((match = pattern.exec(sentence)) !== null) {
          const concept = match[1];
          if (concept && concept.length >= 2) {
            concepts.push({
              text: concept,
              type: 'CONCEPT',
              confidence: 0.6,
              positions: [{ sentence }],
              properties: {}
            });
          }
        }
      }
    }
    return concepts;
  }

  _findPositions(content, text) {
    const positions = [];
    let index = content.indexOf(text);
    while (index !== -1) {
      positions.push({ start: index, end: index + text.length });
      index = content.indexOf(text, index + 1);
    }
    return positions;
  }

  _deduplicateEntities(entities) {
    const uniqueMap = new Map();
    for (const entity of entities) {
      const key = `${entity.type}:${entity.text}`;
      if (uniqueMap.has(key)) {
        const existing = uniqueMap.get(key);
        existing.confidence = Math.max(existing.confidence, entity.confidence);
        existing.positions.push(...entity.positions);
      } else {
        uniqueMap.set(key, { ...entity });
      }
    }
    return Array.from(uniqueMap.values());
  }
}

class RelationExtractor {
  constructor() {
    this.relationPatterns = [
      { pattern: /(.*?)是(.*?)的(.*?)/g, label: '属于', confidence: 0.7 },
      { pattern: /(.*?)位于(.*?)/g, label: '位于', confidence: 0.75 },
      { pattern: /(.*?)成立于(.*?)/g, label: '成立于', confidence: 0.8 },
      { pattern: /(.*?)创建了(.*?)/g, label: '创建', confidence: 0.7 },
      { pattern: /(.*?)开发了(.*?)/g, label: '开发', confidence: 0.7 },
      { pattern: /(.*?)收购了(.*?)/g, label: '收购', confidence: 0.75 },
      { pattern: /(.*?)投资(.*?)/g, label: '投资', confidence: 0.65 },
      { pattern: /(.*?)与(.*?)合作/g, label: '合作', confidence: 0.7 },
      { pattern: /(.*?)的总部在(.*?)/g, label: '总部位于', confidence: 0.8 },
      { pattern: /(.*?)在(.*?)成立/g, label: '成立于', confidence: 0.7 },
      { pattern: /(.*?)由(.*?)领导/g, label: '由...领导', confidence: 0.7 },
      { pattern: /(.*?)担任(.*?)职务/g, label: '担任', confidence: 0.7 }
    ];
  }

  extract(entities, parsedDoc) {
    const relations = [];
    const sentences = parsedDoc.sentences;

    for (const sentence of sentences) {
      const sentenceEntities = this._findEntitiesInSentence(entities, sentence);
      if (sentenceEntities.length < 2) continue;

      const patternRelations = this._extractByPatterns(sentence, sentenceEntities);
      relations.push(...patternRelations);

      const proximityRelations = this._extractByProximity(sentence, sentenceEntities);
      relations.push(...proximityRelations);
    }

    const uniqueRelations = this._deduplicateRelations(relations);
    return uniqueRelations.map((rel, index) => ({
      id: `rel_${Date.now()}_${index}`,
      source: rel.source,
      target: rel.target,
      label: rel.label,
      confidence: rel.confidence,
      evidence: rel.evidence || [],
      properties: rel.properties || {}
    }));
  }

  _findEntitiesInSentence(entities, sentence) {
    const found = [];
    for (const entity of entities) {
      if (sentence.includes(entity.text)) {
        found.push(entity);
      }
    }
    return found;
  }

  _extractByPatterns(sentence, entities) {
    const relations = [];

    for (const { pattern, label, confidence } of this.relationPatterns) {
      let match;
      while ((match = pattern.exec(sentence)) !== null) {
        const sourceText = match[1] ? match[1].trim() : '';
        const targetText = match[2] ? match[2].trim() : '';

        const sourceEntity = this._matchEntityByText(entities, sourceText);
        const targetEntity = this._matchEntityByText(entities, targetText);

        if (sourceEntity && targetEntity) {
          relations.push({
            source: sourceEntity.id,
            target: targetEntity.id,
            sourceText: sourceEntity.text,
            targetText: targetEntity.text,
            label,
            confidence,
            evidence: [{ sentence, match: match[0] }]
          });
        }
      }
    }

    return relations;
  }

  _matchEntityByText(entities, text) {
    if (!text) return null;
    for (const entity of entities) {
      if (text.includes(entity.text) || entity.text.includes(text)) {
        return entity;
      }
    }
    return null;
  }

  _extractByProximity(sentence, entities) {
    const relations = [];
    if (entities.length < 2) return relations;

    const sortedEntities = [...entities].sort((a, b) => {
      const idxA = sentence.indexOf(a.text);
      const idxB = sentence.indexOf(b.text);
      return idxA - idxB;
    });

    for (let i = 0; i < sortedEntities.length - 1; i++) {
      const source = sortedEntities[i];
      const target = sortedEntities[i + 1];
      const idx1 = sentence.indexOf(source.text);
      const idx2 = sentence.indexOf(target.text);
      const distance = Math.abs(idx2 - idx1 - source.text.length);

      if (distance < 50) {
        relations.push({
          source: source.id,
          target: target.id,
          sourceText: source.text,
          targetText: target.text,
          label: '相关',
          confidence: 0.4 + Math.max(0, (50 - distance) / 100),
          evidence: [{ sentence, distance }]
        });
      }
    }

    return relations;
  }

  _deduplicateRelations(relations) {
    const uniqueMap = new Map();
    for (const rel of relations) {
      const key = `${rel.source}:${rel.target}:${rel.label}`;
      if (uniqueMap.has(key)) {
        const existing = uniqueMap.get(key);
        existing.confidence = Math.max(existing.confidence, rel.confidence);
        existing.evidence.push(...(rel.evidence || []));
      } else {
        uniqueMap.set(key, { ...rel });
      }
    }
    return Array.from(uniqueMap.values());
  }
}

class TemporalExtractor {
  constructor() {
    this.temporalKeywords = {
      before: ['之前', '以前', '此前', '之前'],
      after: ['之后', '以后', '此后', '之后'],
      during: ['期间', '同时', '过程中', '中'],
      start: ['开始', '起始', '从...开始', '自...起'],
      end: ['结束', '截止', '到...为止', '截至']
    };
  }

  extract(parsedDoc, entities, relations) {
    const temporalExpressions = [];
    const content = parsedDoc.content;

    const dateEntities = entities.filter(e => e.type === 'DATE');

    for (const dateEntity of dateEntities) {
      const temporalExpr = this._analyzeTemporalContext(dateEntity, content, entities, relations);
      if (temporalExpr) {
        temporalExpressions.push(temporalExpr);
      }
    }

    return temporalExpressions;
  }

  _analyzeTemporalContext(dateEntity, content, entities, relations) {
    const dateText = dateEntity.text;
    const index = content.indexOf(dateText);
    if (index === -1) return null;

    const contextBefore = content.substring(Math.max(0, index - 50), index);
    const contextAfter = content.substring(index, Math.min(content.length, index + dateText.length + 50));
    const fullContext = contextBefore + dateText + contextAfter;

    let validFrom = null;
    let validTo = null;
    let temporalType = 'point';

    if (this._containsKeyword(contextBefore, ['从', '自', '由', '开始于', '起始于'])) {
      validFrom = dateText;
      temporalType = 'start';
    }

    if (this._containsKeyword(contextAfter, ['结束', '截止', '为止', '截至'])) {
      validTo = dateText;
      temporalType = 'end';
    }

    if (this._containsKeyword(contextBefore, ['成立于', '创建于', '建于', '诞生于'])) {
      validFrom = dateText;
      temporalType = 'start';
    }

    return {
      dateText,
      temporalType,
      validFrom,
      validTo,
      context: fullContext,
      confidence: 0.6,
      relatedEntities: this._findRelatedEntities(dateEntity, entities, content)
    };
  }

  _containsKeyword(text, keywords) {
    return keywords.some(kw => text.includes(kw));
  }

  _findRelatedEntities(dateEntity, entities, content) {
    const related = [];
    const datePos = content.indexOf(dateEntity.text);

    for (const entity of entities) {
      if (entity.type === 'DATE') continue;
      const entityPos = content.indexOf(entity.text);
      if (entityPos !== -1 && Math.abs(entityPos - datePos) < 200) {
        related.push(entity.id);
      }
    }

    return related;
  }
}

class ExtractionPipeline {
  constructor() {
    this.parser = new DocumentParser();
    this.entityExtractor = new EntityExtractor();
    this.relationExtractor = new RelationExtractor();
    this.temporalExtractor = new TemporalExtractor();
    this.filters = [];
  }

  addFilter(filterFn) {
    this.filters.push(filterFn);
  }

  async process(documentId, content, options = {}) {
    const result = new ExtractionResult(documentId);

    const parsedDoc = this.parser.parse(documentId, content, options.format);

    const entities = this.entityExtractor.extract(parsedDoc);
    for (const entity of entities) {
      result.addEntity(entity);
    }

    const relations = this.relationExtractor.extract(entities, parsedDoc);
    for (const rel of relations) {
      result.addRelation(rel);
    }

    const temporalExprs = this.temporalExtractor.extract(parsedDoc, entities, relations);
    for (const expr of temporalExprs) {
      result.addTemporalExpression(expr);
    }

    let filteredResult = result;
    for (const filter of this.filters) {
      filteredResult = filter(filteredResult);
    }

    filteredResult.confidence = this._calculateOverallConfidence(filteredResult);

    return filteredResult;
  }

  _calculateOverallConfidence(result) {
    const entityConf = result.entities.reduce((sum, e) => sum + e.confidence, 0) / Math.max(result.entities.length, 1);
    const relationConf = result.relations.reduce((sum, r) => sum + r.confidence, 0) / Math.max(result.relations.length, 1);
    return (entityConf * 0.6 + relationConf * 0.4);
  }

  async processBatch(documents, options = {}) {
    const results = [];
    for (const doc of documents) {
      const result = await this.process(doc.id, doc.content, options);
      results.push(result);
    }
    return results;
  }
}

module.exports = {
  DocumentParser,
  EntityExtractor,
  RelationExtractor,
  TemporalExtractor,
  ExtractionPipeline
};
