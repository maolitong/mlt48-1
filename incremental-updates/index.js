const { v4: uuidv4 } = require('uuid');

class IncrementalUpdateManager {
  constructor(graphStore) {
    this.graphStore = graphStore;
    this.pendingUpdates = [];
    this.updateHistory = [];
    this.batchSize = 50;
    this.maxPending = 500;
    this.lastUpdateTimestamp = null;
    this.changeLog = [];
  }

  queueUpdate(update) {
    if (this.pendingUpdates.length >= this.maxPending) {
      throw new Error('Update queue is full');
    }

    const updateEntry = {
      id: uuidv4(),
      timestamp: new Date().toISOString(),
      type: update.type,
      data: update.data,
      status: 'pending',
      source: update.source || 'manual',
      userId: update.userId || 'system'
    };

    this.pendingUpdates.push(updateEntry);
    return updateEntry;
  }

  queueUpdates(updates) {
    const results = [];
    for (const update of updates) {
      results.push(this.queueUpdate(update));
    }
    return results;
  }

  processPendingUpdates(options = {}) {
    const { dryRun = false, userId = 'system' } = options;
    const results = {
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      details: []
    };

    const toProcess = this.pendingUpdates.splice(0, this.batchSize);

    for (const update of toProcess) {
      try {
        let result;

        switch (update.type) {
          case 'add_node':
            result = this._processAddNode(update, dryRun, userId);
            break;
          case 'update_node':
            result = this._processUpdateNode(update, dryRun, userId);
            break;
          case 'delete_node':
            result = this._processDeleteNode(update, dryRun, userId);
            break;
          case 'add_edge':
            result = this._processAddEdge(update, dryRun, userId);
            break;
          case 'update_edge':
            result = this._processUpdateEdge(update, dryRun, userId);
            break;
          case 'delete_edge':
            result = this._processDeleteEdge(update, dryRun, userId);
            break;
          default:
            result = { success: false, error: 'Unknown update type' };
        }

        results.processed++;
        if (result.success) {
          results.succeeded++;
        } else {
          results.failed++;
        }

        results.details.push({
          updateId: update.id,
          type: update.type,
          success: result.success,
          error: result.error,
          data: result.data
        });

        if (!dryRun && result.success) {
          this._addToChangeLog(update, result);
        }

      } catch (e) {
        results.failed++;
        results.details.push({
          updateId: update.id,
          type: update.type,
          success: false,
          error: e.message
        });
      }
    }

    if (!dryRun) {
      this.lastUpdateTimestamp = new Date().toISOString();
      this.updateHistory.push({
        timestamp: this.lastUpdateTimestamp,
        processed: results.processed,
        succeeded: results.succeeded,
        failed: results.failed
      });
    }

    return results;
  }

  _processAddNode(update, dryRun, userId) {
    if (dryRun) {
      const exists = this.graphStore.getNode(update.data.id);
      return { success: !exists, data: update.data };
    }

    try {
      const node = this.graphStore.addNode(update.data, userId);
      return { success: true, data: node.toJSON() };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  _processUpdateNode(update, dryRun, userId) {
    const nodeId = update.data.id;
    const exists = this.graphStore.getNode(nodeId);

    if (!exists) {
      return { success: false, error: 'Node not found' };
    }

    if (dryRun) {
      return { success: true, data: { ...exists.toJSON(), ...update.data } };
    }

    try {
      const updated = this.graphStore.updateNode(nodeId, update.data, userId);
      return { success: true, data: updated.toJSON() };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  _processDeleteNode(update, dryRun, userId) {
    const nodeId = update.data.id;
    const exists = this.graphStore.getNode(nodeId);

    if (!exists) {
      return { success: false, error: 'Node not found' };
    }

    if (dryRun) {
      return { success: true, data: { id: nodeId } };
    }

    try {
      const deleted = this.graphStore.deleteNode(nodeId, userId);
      return { success: deleted, data: { id: nodeId } };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  _processAddEdge(update, dryRun, userId) {
    if (dryRun) {
      const sourceExists = this.graphStore.getNode(update.data.source);
      const targetExists = this.graphStore.getNode(update.data.target);
      return {
        success: sourceExists && targetExists,
        data: update.data,
        error: !sourceExists ? 'Source node not found' : (!targetExists ? 'Target node not found' : null)
      };
    }

    try {
      const edge = this.graphStore.addEdge(update.data, userId);
      return { success: true, data: edge.toJSON() };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  _processUpdateEdge(update, dryRun, userId) {
    const edgeId = update.data.id;
    const exists = this.graphStore.getEdge(edgeId);

    if (!exists) {
      return { success: false, error: 'Edge not found' };
    }

    if (dryRun) {
      return { success: true, data: { ...exists.toJSON(), ...update.data } };
    }

    try {
      const updated = this.graphStore.updateEdge(edgeId, update.data, userId);
      return { success: true, data: updated.toJSON() };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  _processDeleteEdge(update, dryRun, userId) {
    const edgeId = update.data.id;
    const exists = this.graphStore.getEdge(edgeId);

    if (!exists) {
      return { success: false, error: 'Edge not found' };
    }

    if (dryRun) {
      return { success: true, data: { id: edgeId } };
    }

    try {
      const deleted = this.graphStore.deleteEdge(edgeId, userId);
      return { success: deleted, data: { id: edgeId } };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  _addToChangeLog(update, result) {
    this.changeLog.push({
      updateId: update.id,
      type: update.type,
      timestamp: new Date().toISOString(),
      data: result.data,
      userId: update.userId
    });

    if (this.changeLog.length > 10000) {
      this.changeLog.shift();
    }
  }

  getPendingCount() {
    return this.pendingUpdates.length;
  }

  getUpdateStats() {
    return {
      pending: this.pendingUpdates.length,
      historyCount: this.updateHistory.length,
      lastUpdate: this.lastUpdateTimestamp,
      changeLogCount: this.changeLog.length
    };
  }

  getChangeLog(limit = 100, offset = 0) {
    const log = [...this.changeLog].reverse();
    return {
      total: log.length,
      offset,
      limit,
      results: log.slice(offset, offset + limit)
    };
  }

  mergeDuplicateNodes(nodeIds, primaryId, userId = 'system') {
    if (!primaryId || !nodeIds.includes(primaryId)) {
      primaryId = nodeIds[0];
    }

    const primaryNode = this.graphStore.getNode(primaryId);
    if (!primaryNode) {
      throw new Error('Primary node not found');
    }

    const mergedProperties = { ...primaryNode.properties };
    const mergedAliases = [...primaryNode.aliases];
    const mergedEvidence = [...primaryNode.evidence];

    for (const nodeId of nodeIds) {
      if (nodeId === primaryId) continue;

      const node = this.graphStore.getNode(nodeId);
      if (!node) continue;

      Object.assign(mergedProperties, node.properties);

      for (const alias of node.aliases) {
        if (!mergedAliases.includes(alias)) {
          mergedAliases.push(alias);
        }
      }

      if (!mergedAliases.includes(node.label)) {
        mergedAliases.push(node.label);
      }

      mergedEvidence.push(...node.evidence);

      this._redirectEdges(nodeId, primaryId, userId);

      this.graphStore.deleteNode(nodeId, userId);
    }

    this.graphStore.updateNode(primaryId, {
      properties: mergedProperties,
      aliases: mergedAliases,
      evidence: mergedEvidence
    }, userId);

    return {
      primaryId,
      mergedCount: nodeIds.length - 1,
      node: this.graphStore.getNode(primaryId).toJSON()
    };
  }

  _redirectEdges(oldNodeId, newNodeId, userId) {
    const outgoing = this.graphStore.adjacencyList.get(oldNodeId) || [];
    const incoming = this.graphStore.reverseAdjacencyList.get(oldNodeId) || [];

    for (const edgeId of outgoing) {
      const edge = this.graphStore.getEdge(edgeId);
      if (edge && edge.target !== newNodeId) {
        this.graphStore.updateEdge(edgeId, { source: newNodeId }, userId);
      }
    }

    for (const edgeId of incoming) {
      const edge = this.graphStore.getEdge(edgeId);
      if (edge && edge.source !== newNodeId) {
        this.graphStore.updateEdge(edgeId, { target: newNodeId }, userId);
      }
    }
  }

  calculateDiff(oldGraph, newGraph) {
    const oldNodes = new Map(oldGraph.nodes.map(n => [n.id, n]));
    const newNodes = new Map(newGraph.nodes.map(n => [n.id, n]));
    const oldEdges = new Map(oldGraph.edges.map(e => [e.id, e]));
    const newEdges = new Map(newGraph.edges.map(e => [e.id, e]));

    const nodeChanges = { added: [], removed: [], updated: [] };
    const edgeChanges = { added: [], removed: [], updated: [] };

    for (const [id, node] of newNodes) {
      if (!oldNodes.has(id)) {
        nodeChanges.added.push(node);
      } else {
        const oldNode = oldNodes.get(id);
        if (JSON.stringify(oldNode) !== JSON.stringify(node)) {
          nodeChanges.updated.push({ before: oldNode, after: node });
        }
      }
    }

    for (const [id, node] of oldNodes) {
      if (!newNodes.has(id)) {
        nodeChanges.removed.push(node);
      }
    }

    for (const [id, edge] of newEdges) {
      if (!oldEdges.has(id)) {
        edgeChanges.added.push(edge);
      } else {
        const oldEdge = oldEdges.get(id);
        if (JSON.stringify(oldEdge) !== JSON.stringify(edge)) {
          edgeChanges.updated.push({ before: oldEdge, after: edge });
        }
      }
    }

    for (const [id, edge] of oldEdges) {
      if (!newEdges.has(id)) {
        edgeChanges.removed.push(edge);
      }
    }

    return {
      nodes: nodeChanges,
      edges: edgeChanges,
      summary: {
        nodesAdded: nodeChanges.added.length,
        nodesRemoved: nodeChanges.removed.length,
        nodesUpdated: nodeChanges.updated.length,
        edgesAdded: edgeChanges.added.length,
        edgesRemoved: edgeChanges.removed.length,
        edgesUpdated: edgeChanges.updated.length
      }
    };
  }
}

module.exports = {
  IncrementalUpdateManager
};
