// Keep revocation sticky: only a missing grant may be initialized.
export function grantIfUninitialized(current) {
  return current === null ? true : current;
}

export function isActiveAdminGrant(value) {
  return value === true;
}
