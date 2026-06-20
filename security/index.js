const { v4: uuidv4 } = require('uuid');

class Permission {
  constructor() {
    this.roles = new Map();
    this.users = new Map();
    this.departments = new Map();
    this.securityLevels = ['public', 'internal', 'secret', 'top_secret'];
    this._initDefaultRoles();
  }

  _initDefaultRoles() {
    this.roles.set('admin', {
      name: 'admin',
      description: '系统管理员',
      permissions: ['*'],
      securityLevel: 'top_secret'
    });

    this.roles.set('editor', {
      name: 'editor',
      description: '编辑人员',
      permissions: ['node.create', 'node.read', 'node.update', 'edge.create', 'edge.read', 'edge.update', 'query.execute', 'version.create'],
      securityLevel: 'secret'
    });

    this.roles.set('viewer', {
      name: 'viewer',
      description: '只读用户',
      permissions: ['node.read', 'edge.read', 'query.execute'],
      securityLevel: 'internal'
    });

    this.roles.set('guest', {
      name: 'guest',
      description: '访客',
      permissions: ['node.read', 'edge.read'],
      securityLevel: 'public'
    });

    this.departments.set('default', {
      id: 'default',
      name: '默认部门',
      description: '默认部门'
    });
  }

  addRole(roleName, permissions, securityLevel = 'internal', description = '') {
    this.roles.set(roleName, {
      name: roleName,
      description,
      permissions,
      securityLevel
    });
  }

  addUser(userId, { username = userId, role = 'viewer', department = 'default', customPermissions = [] }) {
    const roleConfig = this.roles.get(role);
    if (!roleConfig) {
      throw new Error(`Role ${role} not found`);
    }

    const user = {
      id: userId,
      username,
      role,
      department,
      securityLevel: roleConfig.securityLevel,
      permissions: [...roleConfig.permissions, ...customPermissions],
      createdAt: new Date().toISOString()
    };

    this.users.set(userId, user);
    return user;
  }

  getUser(userId) {
    return this.users.get(userId) || null;
  }

  updateUser(userId, updates) {
    const user = this.users.get(userId);
    if (!user) return null;

    if (updates.role) {
      const roleConfig = this.roles.get(updates.role);
      if (roleConfig) {
        user.role = updates.role;
        user.securityLevel = roleConfig.securityLevel;
        user.permissions = [...roleConfig.permissions, ...(user.permissions || [])];
      }
    }

    if (updates.department !== undefined) user.department = updates.department;
    if (updates.securityLevel !== undefined) user.securityLevel = updates.securityLevel;
    if (updates.customPermissions) {
      user.permissions = [...user.permissions, ...updates.customPermissions];
    }

    this.users.set(userId, user);
    return user;
  }

  addDepartment(departmentId, name, description = '') {
    this.departments.set(departmentId, {
      id: departmentId,
      name,
      description,
      createdAt: new Date().toISOString()
    });
  }

  getDepartment(departmentId) {
    return this.departments.get(departmentId) || null;
  }

  hasPermission(userId, permission) {
    const user = this.users.get(userId);
    if (!user) return false;

    if (user.permissions.includes('*')) return true;

    if (user.permissions.includes(permission)) return true;

    const [resource, action] = permission.split('.');
    if (user.permissions.includes(`${resource}.*`)) return true;

    return false;
  }

  canAccessNode(userId, node) {
    const user = this.users.get(userId);
    if (!user) return false;

    const userLevelIdx = this.securityLevels.indexOf(user.securityLevel);
    const nodeLevelIdx = this.securityLevels.indexOf(node.securityLevel);

    if (userLevelIdx < nodeLevelIdx) return false;

    if (node.department !== 'default' && node.department !== user.department) {
      return false;
    }

    return true;
  }

  canAccessEdge(userId, edge) {
    const user = this.users.get(userId);
    if (!user) return false;

    const userLevelIdx = this.securityLevels.indexOf(user.securityLevel);
    const edgeLevelIdx = this.securityLevels.indexOf(edge.securityLevel);

    if (userLevelIdx < edgeLevelIdx) return false;

    if (edge.department !== 'default' && edge.department !== user.department) {
      return false;
    }

    return true;
  }

  filterNodes(userId, nodes) {
    return nodes.filter(node => this.canAccessNode(userId, node));
  }

  filterEdges(userId, edges) {
    return edges.filter(edge => this.canAccessEdge(userId, edge));
  }

  getUserDepartment(userId) {
    const user = this.users.get(userId);
    return user ? user.department : null;
  }

  getUserSecurityLevel(userId) {
    const user = this.users.get(userId);
    return user ? user.securityLevel : 'public';
  }

  listRoles() {
    return Array.from(this.roles.values());
  }

  listUsers() {
    return Array.from(this.users.values());
  }

  listDepartments() {
    return Array.from(this.departments.values());
  }
}

class PermissionMiddleware {
  constructor(permission) {
    this.permission = permission;
  }

  requirePermission(permission) {
    return (req, res, next) => {
      const userId = req.user?.id || req.headers['x-user-id'];
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized' });
      }

      if (!this.permission.hasPermission(userId, permission)) {
        return res.status(403).json({ error: 'Forbidden', permission });
      }

      req.user = this.permission.getUser(userId);
      next();
    };
  }

  requireNodeAccess(nodeIdParam = 'id') {
    return (req, res, next) => {
      const userId = req.user?.id || req.headers['x-user-id'];
      const nodeId = req.params[nodeIdParam] || req.body?.nodeId;

      if (!userId || !nodeId) {
        return next();
      }

      const node = req.graphStore?.getNode?.(nodeId);
      if (!node) {
        return res.status(404).json({ error: 'Node not found' });
      }

      if (!this.permission.canAccessNode(userId, node)) {
        return res.status(403).json({ error: 'Access denied' });
      }

      next();
    };
  }

  filterResult(userId, result) {
    if (!userId) return result;

    if (result.nodes) {
      result.nodes = this.permission.filterNodes(userId, result.nodes);
    }

    if (result.edges) {
      result.edges = this.permission.filterEdges(userId, result.edges);
    }

    return result;
  }
}

class AuditService {
  constructor() {
    this.logs = [];
    this.maxLogs = 10000;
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

    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }

    return entry;
  }

  query({ userId, action, resourceType, resourceId, startTime, endTime, limit = 100, offset = 0 }) {
    let results = [...this.logs].reverse();

    if (userId) results = results.filter(l => l.userId === userId);
    if (action) results = results.filter(l => l.action === action);
    if (resourceType) results = results.filter(l => l.resourceType === resourceType);
    if (resourceId) results = results.filter(l => l.resourceId === resourceId);
    if (startTime) results = results.filter(l => l.timestamp >= startTime);
    if (endTime) results = results.filter(l => l.timestamp <= endTime);

    return {
      total: results.length,
      offset,
      limit,
      results: results.slice(offset, offset + limit)
    };
  }

  getStats() {
    const actionCounts = {};
    const userCounts = {};
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    let todayCount = 0;

    for (const log of this.logs) {
      actionCounts[log.action] = (actionCounts[log.action] || 0) + 1;
      userCounts[log.userId] = (userCounts[log.userId] || 0) + 1;

      if (new Date(log.timestamp) >= todayStart) {
        todayCount++;
      }
    }

    return {
      totalLogs: this.logs.length,
      todayCount,
      actionCounts,
      userCounts: Object.keys(userCounts).length
    };
  }

  exportLogs(options = {}) {
    const result = this.query(options);
    return {
      format: 'json',
      exportedAt: new Date().toISOString(),
      count: result.total,
      data: result.results
    };
  }

  cleanOldLogs(beforeDate) {
    const before = beforeDate instanceof Date ? beforeDate : new Date(beforeDate);
    const initialCount = this.logs.length;

    this.logs = this.logs.filter(log => new Date(log.timestamp) >= before);

    return {
      removed: initialCount - this.logs.length,
      remaining: this.logs.length
    };
  }
}

class DataSecurityManager {
  constructor() {
    this.securityLevels = ['public', 'internal', 'secret', 'top_secret'];
    this.encryptionEnabled = false;
  }

  setSecurityLevel(resource, level) {
    if (!this.securityLevels.includes(level)) {
      throw new Error(`Invalid security level: ${level}`);
    }
    resource.securityLevel = level;
  }

  setDepartment(resource, department) {
    resource.department = department;
  }

  canAccess(userLevel, resourceLevel, userDepartment, resourceDepartment) {
    const userLevelIdx = this.securityLevels.indexOf(userLevel);
    const resourceLevelIdx = this.securityLevels.indexOf(resourceLevel);

    if (userLevelIdx < resourceLevelIdx) return false;
    if (resourceDepartment !== 'default' && resourceDepartment !== userDepartment) return false;

    return true;
  }

  maskData(data, userLevel, userDepartment) {
    if (!data) return data;

    const masked = JSON.parse(JSON.stringify(data));

    if (masked.nodes) {
      masked.nodes = masked.nodes.filter(node =>
        this.canAccess(userLevel, node.securityLevel, userDepartment, node.department)
      ).map(node => this._maskNode(node, userLevel));
    }

    if (masked.edges) {
      masked.edges = masked.edges.filter(edge =>
        this.canAccess(userLevel, edge.securityLevel, userDepartment, edge.department)
      ).map(edge => this._maskEdge(edge, userLevel));
    }

    return masked;
  }

  _maskNode(node, userLevel) {
    const masked = { ...node };

    if (userLevel === 'public') {
      if (masked.properties) {
        for (const key of Object.keys(masked.properties)) {
          if (['phone', 'email', 'id_card', 'address'].includes(key.toLowerCase())) {
            masked.properties[key] = this._maskValue(masked.properties[key]);
          }
        }
      }
    }

    return masked;
  }

  _maskEdge(edge, userLevel) {
    return { ...edge };
  }

  _maskValue(value) {
    if (typeof value !== 'string') return value;
    if (value.length <= 4) return '****';
    return value.substring(0, 2) + '****' + value.substring(value.length - 2);
  }

  classifySensitivity(text) {
    const sensitivePatterns = {
      top_secret: ['绝密', '核心机密', '最高机密'],
      secret: ['机密', '秘密', '保密'],
      internal: ['内部', '对内', '仅供内部'],
      public: ['公开', '对外', '可公开']
    };

    for (const [level, patterns] of Object.entries(sensitivePatterns)) {
      for (const pattern of patterns) {
        if (text.includes(pattern)) {
          return level;
        }
      }
    }

    return 'public';
  }
}

module.exports = {
  Permission,
  PermissionMiddleware,
  AuditService,
  DataSecurityManager
};
