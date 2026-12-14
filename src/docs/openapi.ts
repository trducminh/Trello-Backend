type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

interface RouteDoc {
  method: Method;
  path: string;
  tag: string;
  summary: string;
  auth?: 'bearer' | 'none' | 'cookie';
  body?: Record<string, string>;
  query?: string[];
  multipart?: boolean;
  status?: number;
}

const R = (
  method: Method,
  path: string,
  tag: string,
  summary: string,
  extra: Omit<RouteDoc, 'method' | 'path' | 'tag' | 'summary'> = {},
): RouteDoc => ({ method, path, tag, summary, ...extra });

const routes: RouteDoc[] = [
  R('post', '/auth/register', 'Auth', 'Register (generic response)', { auth: 'none', status: 201, body: { fullName: 'string', email: 'string', password: 'string' } }),
  R('get', '/auth/verify', 'Auth', 'Verify email', { auth: 'none', query: ['token'] }),
  R('post', '/auth/login', 'Auth', 'Login -> {accessToken, user} + refresh cookie', { auth: 'none', body: { email: 'string', password: 'string' } }),
  R('post', '/auth/renew', 'Auth', 'Rotate refresh cookie -> {accessToken, user}', { auth: 'cookie' }),
  R('post', '/auth/logout', 'Auth', 'Logout this device', { auth: 'cookie', status: 204 }),
  R('post', '/auth/forgot-password', 'Auth', 'Request reset link by email', { auth: 'none', body: { email: 'string' } }),
  R('post', '/auth/reset-password', 'Auth', 'Reset password with token', { auth: 'none', body: { token: 'string', newPassword: 'string' } }),
  R('post', '/auth/change-password', 'Auth', 'Change password, revoke other sessions', { body: { currentPassword: 'string', newPassword: 'string' } }),

  R('get', '/users/me', 'Users', 'Current user'),
  R('patch', '/users/me', 'Users', 'Update profile', { body: { fullName: 'string' } }),
  R('get', '/users/me/recent-cards', 'Users', 'Cards I acted on most recently'),
  R('post', '/users/me/avatar', 'Users', 'Upload avatar (image/*)', { multipart: true }),
  R('get', '/users/{id}/avatar', 'Users', 'Avatar image (public)', { auth: 'none' }),

  R('get', '/workspaces', 'Workspaces', 'My workspaces with boards'),
  R('post', '/workspaces', 'Workspaces', 'Create workspace', { status: 201, body: { name: 'string', description: 'string?' } }),
  R('get', '/workspaces/{id}', 'Workspaces', 'Workspace with members'),
  R('patch', '/workspaces/{id}', 'Workspaces', 'Update workspace (OWNER/ADMIN)', { body: { name: 'string?', description: 'string?' } }),
  R('delete', '/workspaces/{id}', 'Workspaces', 'Delete workspace (OWNER)', { status: 204 }),
  R('post', '/workspaces/{id}/members', 'Workspaces', 'Add member by email', { status: 201, body: { email: 'string', role: 'ADMIN|MEMBER' } }),
  R('patch', '/workspaces/{id}/members/{userId}', 'Workspaces', 'Change member role', { body: { role: 'ADMIN|MEMBER' } }),
  R('delete', '/workspaces/{id}/members/{userId}', 'Workspaces', 'Remove member (userId=me to leave)', { status: 204 }),
  R('get', '/workspaces/{id}/stats', 'Workspaces', 'Workspace stats'),

  R('get', '/workspaces/{id}/boards', 'Boards', 'List boards', { query: ['archived'] }),
  R('post', '/workspaces/{id}/boards', 'Boards', 'Create board (seeds 3 lists)', { status: 201, body: { name: 'string', description: 'string?', background: 'string?' } }),
  R('get', '/boards/{id}', 'Boards', 'Board with members, labels, lists, cards'),
  R('patch', '/boards/{id}', 'Boards', 'Update board (board ADMIN)', { body: { name: 'string?', description: 'string?', background: 'string?' } }),
  R('patch', '/boards/{id}/archive', 'Boards', 'Archive/unarchive board', { body: { isArchived: 'boolean' } }),
  R('delete', '/boards/{id}', 'Boards', 'Delete board', { status: 204 }),
  R('put', '/boards/{id}/members/{userId}', 'Boards', 'Set board role', { body: { role: 'ADMIN|MEMBER' } }),
  R('get', '/boards/{id}/archived', 'Boards', 'Archived lists and cards'),
  R('get', '/boards/{id}/cards/search', 'Boards', 'Search cards', { query: ['q', 'memberId', 'labelId', 'listId', 'priority', 'due'] }),
  R('get', '/boards/{id}/stats', 'Boards', 'Board stats'),

  R('get', '/boards/{id}/activity', 'Activity', 'Board activity, newest first', { query: ['cursor', 'limit'] }),
  R('get', '/cards/{id}/activity', 'Activity', 'Card activity, newest first', { query: ['cursor', 'limit'] }),

  R('get', '/notifications', 'Notifications', 'My notifications, newest first', { query: ['cursor', 'limit', 'unreadOnly'] }),
  R('get', '/notifications/unread-count', 'Notifications', 'Unread count'),
  R('patch', '/notifications/{id}/read', 'Notifications', 'Mark one as read'),
  R('post', '/notifications/read-all', 'Notifications', 'Mark all as read'),

  R('get', '/boards/{id}/workload', 'Workload', 'Workload per member of a board'),
  R('get', '/boards/{id}/workload/cards', 'Workload', 'Cards of a member, or unassigned cards (memberId=none)', { query: ['memberId'] }),
  R('get', '/workspaces/{id}/workload', 'Workload', 'Workload per member of a workspace'),
  R('get', '/workspaces/{id}/workload/cards', 'Workload', 'Cards of a member, or unassigned cards (memberId=none)', { query: ['memberId'] }),
  R('put', '/workspaces/{id}/workload-thresholds', 'Workload', 'Set thresholds (OWNER/ADMIN)', { body: { low: 'number', high: 'number' } }),

  R('get', '/support/tickets', 'Support', 'My support tickets', { query: ['status', 'page', 'pageSize'] }),
  R('post', '/support/tickets', 'Support', 'Create support ticket', { status: 201, body: { title: 'string', type: 'TECHNICAL|ACCOUNT|FEATURE|OTHER', description: 'string', priority: 'string?' } }),
  R('get', '/support/tickets/{id}', 'Support', 'Ticket with messages (owner or SUPER_ADMIN)'),
  R('post', '/support/tickets/{id}/messages', 'Support', 'Reply; status is for SUPER_ADMIN only', { status: 201, body: { content: 'string', status: 'string?' } }),
  R('post', '/support/tickets/{id}/attachments', 'Support', 'Attach a file, optionally to one of my messages', { multipart: true, status: 201, query: ['messageId'] }),
  R('get', '/support/attachments/{id}/download', 'Support', 'Download ticket attachment'),

  R('get', '/boards/{id}/labels', 'Labels', 'List labels'),
  R('post', '/boards/{id}/labels', 'Labels', 'Create label', { status: 201, body: { name: 'string', color: '#RRGGBB' } }),
  R('patch', '/labels/{id}', 'Labels', 'Update label', { body: { name: 'string?', color: '#RRGGBB?' } }),
  R('delete', '/labels/{id}', 'Labels', 'Delete label', { status: 204 }),

  R('post', '/boards/{id}/lists', 'Lists', 'Create list (appended)', { status: 201, body: { name: 'string' } }),
  R('patch', '/lists/{id}', 'Lists', 'Update list', { body: { name: 'string?', isDone: 'boolean?' } }),
  R('patch', '/lists/{id}/move', 'Lists', 'Move list between neighbours', { body: { prevId: 'uuid?', nextId: 'uuid?' } }),
  R('patch', '/lists/{id}/archive', 'Lists', 'Archive/unarchive list', { body: { isArchived: 'boolean' } }),
  R('delete', '/lists/{id}', 'Lists', 'Delete list', { status: 204 }),

  R('post', '/lists/{id}/cards', 'Cards', 'Create card (appended)', { status: 201, body: { title: 'string' } }),
  R('get', '/cards/{id}', 'Cards', 'Card detail'),
  R('patch', '/cards/{id}', 'Cards', 'Update card', { body: { title: 'string?', description: 'string|null?', dueDate: 'ISO|null?', priority: 'LOW|MEDIUM|HIGH|URGENT?' } }),
  R('patch', '/cards/{id}/move', 'Cards', 'Move card', { body: { toListId: 'uuid', prevId: 'uuid?', nextId: 'uuid?' } }),
  R('patch', '/cards/{id}/archive', 'Cards', 'Archive/unarchive card', { body: { isArchived: 'boolean' } }),
  R('delete', '/cards/{id}', 'Cards', 'Delete card', { status: 204 }),
  R('post', '/cards/{id}/members', 'Cards', 'Assign member', { status: 204, body: { userId: 'uuid' } }),
  R('delete', '/cards/{id}/members/{userId}', 'Cards', 'Unassign member', { status: 204 }),
  R('post', '/cards/{id}/labels', 'Cards', 'Attach label', { status: 204, body: { labelId: 'uuid' } }),
  R('delete', '/cards/{id}/labels/{labelId}', 'Cards', 'Detach label', { status: 204 }),

  R('post', '/cards/{id}/comments', 'Comments', 'Add comment', { status: 201, body: { content: 'string' } }),
  R('patch', '/comments/{id}', 'Comments', 'Edit comment (author)', { body: { content: 'string' } }),
  R('delete', '/comments/{id}', 'Comments', 'Delete comment (author)', { status: 204 }),

  R('post', '/cards/{id}/checklists', 'Checklists', 'Create checklist', { status: 201, body: { title: 'string' } }),
  R('patch', '/checklists/{id}', 'Checklists', 'Rename checklist', { body: { title: 'string' } }),
  R('delete', '/checklists/{id}', 'Checklists', 'Delete checklist', { status: 204 }),
  R('post', '/checklists/{id}/items', 'Checklists', 'Add item', { status: 201, body: { content: 'string' } }),
  R('patch', '/checklist-items/{id}', 'Checklists', 'Update item', { body: { content: 'string?', isCompleted: 'boolean?' } }),
  R('delete', '/checklist-items/{id}', 'Checklists', 'Delete item', { status: 204 }),

  R('post', '/cards/{id}/attachments', 'Attachments', 'Upload attachment (10 MB)', { status: 201, multipart: true }),
  R('get', '/attachments/{id}/download', 'Attachments', 'Download attachment stream'),
  R('delete', '/attachments/{id}', 'Attachments', 'Delete attachment (uploader or board ADMIN)', { status: 204 }),

  R('get', '/admin/stats', 'Admin', 'System counts'),
  R('get', '/admin/analytics', 'Admin', 'Period counts, previous period and time series', { query: ['from', 'to', 'bucket', 'tz'] }),
  R('get', '/admin/users', 'Admin', 'Users page', { query: ['q', 'status', 'role', 'from', 'to', 'page', 'pageSize'] }),
  R('get', '/admin/users/{id}', 'Admin', 'User detail with workspaces and restriction history'),
  R('patch', '/admin/users/{id}/status', 'Admin', 'Lock, disable or reactivate an account (reason required unless ACTIVE)', { body: { status: 'ACTIVE|LOCKED|DISABLED', reason: 'string?' } }),
  R('patch', '/admin/users/{id}/role', 'Admin', 'Grant or revoke SUPER_ADMIN', { body: { systemRole: 'USER|SUPER_ADMIN' } }),
  R('post', '/admin/users/{id}/reset-password', 'Admin', 'Email a password reset link', { status: 204 }),
  R('get', '/admin/audit-logs', 'Admin', 'Audit log page, newest first', { query: ['q', 'action', 'entityType', 'entityId', 'result', 'from', 'to', 'page', 'pageSize'] }),
  R('get', '/admin/support/stats', 'Admin', 'Ticket counts per status and average resolution time'),
  R('get', '/admin/support/tickets', 'Admin', 'All support tickets', { query: ['q', 'status', 'priority', 'type', 'page', 'pageSize'] }),
  R('patch', '/admin/support/tickets/{id}', 'Admin', 'Change ticket status or priority', { body: { status: 'IN_PROGRESS|WAITING|RESOLVED?', priority: 'string?' } }),
  R('get', '/admin/workspaces', 'Admin', 'Workspaces page', { query: ['q', 'page', 'pageSize'] }),
  R('delete', '/admin/workspaces/{id}', 'Admin', 'Delete workspace', { status: 204 }),
];

const typeOf = (t: string) => {
  const base = t.replace(/\?$/, '');
  if (base === 'boolean') return { type: 'boolean' };
  if (base === 'uuid') return { type: 'string', format: 'uuid' };
  if (base.includes('|') && !base.includes('null')) return { type: 'string', enum: base.split('|') };
  return { type: 'string', description: base };
};

export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const params = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    const query = (r.query ?? []).map((name) => ({ name, in: 'query', required: false, schema: { type: 'string' } }));
    const op: Record<string, unknown> = {
      tags: [r.tag],
      summary: r.summary,
      parameters: [...params, ...query],
      responses: {
        [String(r.status ?? 200)]: { description: r.status === 204 ? 'No content' : 'Success: `{ data }`' },
        default: { description: 'Error: `{ error: { code, message, details? } }`' },
      },
    };
    if (r.auth === undefined || r.auth === 'bearer') op.security = [{ bearer: [] }];
    if (r.auth === 'cookie') op.security = [{ refreshCookie: [] }];
    if (r.body) {
      op.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: Object.entries(r.body).filter(([, t]) => !t.endsWith('?')).map(([k]) => k),
              properties: Object.fromEntries(Object.entries(r.body).map(([k, t]) => [k, typeOf(t)])),
            },
          },
        },
      };
    }
    if (r.multipart) {
      op.requestBody = {
        required: true,
        content: {
          'multipart/form-data': {
            schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
          },
        },
      };
    }
    paths[r.path] = { ...(paths[r.path] ?? {}), [r.method]: op };
  }
  return {
    openapi: '3.0.3',
    info: { title: 'TaskBoard API', version: '1.0.0', description: 'See api-contract.md for response shapes.' },
    servers: [{ url: '/api' }],
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        refreshCookie: { type: 'apiKey', in: 'cookie', name: 'rt' },
      },
    },
    paths,
  };
}

export const documentedRoutes = routes.map((r) => `${r.method.toUpperCase()} ${r.path}`);
