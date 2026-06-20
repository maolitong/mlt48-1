const { v4: uuidv4 } = require('uuid');

class GraphNode {
  constructor({ id, label, properties = {}, validFrom = null, validTo = null, department = 'default', securityLevel = 'public', source = 'extracted', version = 1 }) {
    this.id = id || uuidv4();
    this.label = label;
    this.properties = { ...properties };
    this.validFrom = validFrom;
    this.validTo = validTo;
    this.department = department;
    this.securityLevel = securityLevel;
    this.source = source;
    this.version = version;
    this.createdAt = new Date().toISOString();
    this.updatedAt = new Date().toISOString();
    this.evidence = [];
    this.aliases = [];
  }

  addEvidence(documentId, snippet, confidence = 0.8) {
    this.evidence.push({
      documentId,
      snippet,
      confidence,
      timestamp: new Date().toISOString()
    });
  }

  addAlias(alias) {
    if (!this.aliases.includes(alias)) {
      this.aliases.push(alias);
    }
  }

  isActiveAt(timestamp = new Date()) {
    const time = timestamp instanceof Date ? timestamp : new Date(timestamp);
    if (this.validFrom && time < new Date(this.validFrom)) return false;
    if (this.validTo && time > new Date(this.validTo)) return false;
    return true;
  }

  canAccess(userDepartment, userSecurityLevel) {
    const securityLevels = ['public', 'internal', 'secret', 'top_secret'];
    const userLevel = securityLevels.indexOf(userSecurityLevel);
    const nodeLevel = securityLevels.indexOf(this.securityLevel);
    if (userLevel < nodeLevel) return false;
    if (this.department !== 'default' && this.department !== userDepartment) return false;
    return true;
  }

  toJSON() {
    return {
      id: this.id,
      label: this.label,
      properties: { ...this.properties },
      validFrom: this.validFrom,
      validTo: this.validTo,
      department: this.department,
      securityLevel: this.securityLevel,
      source: this.source,
      version: this.version,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      evidence: [...this.evidence],
      aliases: [...this.aliases]
    };
  }
}

class GraphEdge {
  constructor({ id, source, target, label, properties = {}, validFrom = null, validTo = null, department = 'default', securityLevel = 'public', sourceDoc = null, confidence = 0.8, version = 1 }) {
    this.id = id || uuidv4();
    this.source = source;
    this.target = target;
    this.label = label;
    this.properties = { ...properties };
    this.validFrom = validFrom;
    this.validTo = validTo;
    this.department = department;
    this.securityLevel = securityLevel;
    this.sourceDoc = sourceDoc;
    this.confidence = confidence;
    this.version = version;
    this.createdAt = new Date().toISOString();
    this.updatedAt = new Date().toISOString();
    this.evidence = [];
  }

  addEvidence(documentId, snippet, confidence = 0.8) {
    this.evidence.push({
      documentId,
      snippet,
      confidence,
      timestamp: new Date().toISOString()
    });
    if (confidence > this.confidence) {
      this.confidence = confidence;
    }
  }

  isActiveAt(timestamp = new Date()) {
    const time = timestamp instanceof Date ? timestamp : new Date(timestamp);
    if (this.validFrom && time < new Date(this.validFrom)) return false;
    if (this.validTo && time > new Date(this.validTo)) return false;
    return true;
  }

  canAccess(userDepartment, userSecurityLevel) {
    const securityLevels = ['public', 'internal', 'secret', 'top_secret'];
    const userLevel = securityLevels.indexOf(userSecurityLevel);
    const edgeLevel = securityLevels.indexOf(this.securityLevel);
    if (userLevel < edgeLevel) return false;
    if (this.department !== 'default' && this.department !== userDepartment) return false;
    return true;
  }

  toJSON() {
    return {
      id: this.id,
      source: this.source,
      target: this.target,
      label: this.label,
      properties: { ...this.properties },
      validFrom: this.validFrom,
      validTo: this.validTo,
      department: this.department,
      securityLevel: this.securityLevel,
      sourceDoc: this.sourceDoc,
      confidence: this.confidence,
      version: this.version,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      evidence: [...this.evidence]
    };
  }
}

class ExtractionResult {
  constructor(documentId) {
    this.documentId = documentId;
    this.entities = [];
    this.relations = [];
    this.temporalExpressions = [];
    this.processedAt = new Date().toISOString();
    this.confidence = 0;
  }

  addEntity(entity) {
    this.entities.push(entity);
  }

  addRelation(relation) {
    this.relations.push(relation);
  }

  addTemporalExpression(expr) {
    this.temporalExpressions.push(expr);
  }

  toJSON() {
    return {
      documentId: this.documentId,
      entities: this.entities,
      relations: this.relations,
      temporalExpressions: this.temporalExpressions,
      processedAt: this.processedAt,
      confidence: this.confidence
    };
  }
}

class GraphVersion {
  constructor(versionNumber, description = '') {
    this.versionNumber = versionNumber;
    this.description = description;
    this.timestamp = new Date().toISOString();
    this.nodeChanges = [];
    this.edgeChanges = [];
    this.author = 'system';
  }

  addNodeChange(nodeId, changeType, before, after) {
    this.nodeChanges.push({
      nodeId,
      changeType,
      before: before ? before.toJSON() : null,
      after: after ? after.toJSON() : null,
      timestamp: new Date().toISOString()
    });
  }

  addEdgeChange(edgeId, changeType, before, after) {
    this.edgeChanges.push({
      edgeId,
      changeType,
      before: before ? before.toJSON() : null,
      after: after ? after.toJSON() : null,
      timestamp: new Date().toISOString()
    });
  }

  toJSON() {
    return {
      versionNumber: this.versionNumber,
      description: this.description,
      timestamp: this.timestamp,
      nodeChanges: this.nodeChanges,
      edgeChanges: this.edgeChanges,
      author: this.author
    };
  }
}

class AuditLog {
  constructor() {
    this.logs = [];
  }

  log(action, userId, resourceType, resourceId, details = {}) {
    const entry = {
      id: uuidv4(),
      timestamp: new Date().toISOString(),
      action,
      userId,
      resourceType,
      resourceId,
      details,
      ip: details.ip || 'unknown'
    };
    this.logs.push(entry);
    return entry;
  }

  query({ userId, action, resourceType, startTime, endTime, limit = 100 }) {
    let results = [...this.logs];
    if (userId) results = results.filter(l => l.userId === userId);
    if (action) results = results.filter(l => l.action === action);
    if (resourceType) results = results.filter(l => l.resourceType === resourceType);
    if (startTime) results = results.filter(l => l.timestamp >= startTime);
    if (endTime) results = results.filter(l => l.timestamp <= endTime);
    return results.slice(-limit);
  }
}

module.exports = {
  GraphNode,
  GraphEdge,
  ExtractionResult,
  GraphVersion,
  AuditLog
};
