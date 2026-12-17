const ROLE_HOME_PATHS = {
  STUDENT: '/marketplace',
  VENDOR: '/vendor',
  ADMIN: '/admin',
};

export function getRoleHomePath(role) {
  return ROLE_HOME_PATHS[role] || '/login';
}
