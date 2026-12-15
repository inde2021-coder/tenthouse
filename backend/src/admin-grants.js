/**
 * DEVELOPER NOTE (हिंदी): Admin grant state के pure helpers।
 * grantIfUninitialized केवल null/missing grant को initialize करता है; पहले से false
 * (revoked) grant को true नहीं करना चाहिए। isActiveAdminGrant strict true ही स्वीकारता है।
 * यह authorization का एक छोटा state helper है, पूर्ण route authorization नहीं।
 * संबंधित tests: backend/test/admin-grants.test.js और backend/src/admin-grants.test.js.
 */
// Keep revocation sticky: only a missing grant may be initialized.
export function grantIfUninitialized(current) {
  return current === null ? true : current;
}

export function isActiveAdminGrant(value) {
  return value === true;
}
