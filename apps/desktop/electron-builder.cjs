'use strict';

// 无证书时显式 ad-hoc；有证书时使用 Developer ID，并在生成 dmg/zip 前公证。
const base = require('./electron-builder.json');
const hasCertificate = Boolean(process.env.CSC_LINK);
const mac = {
  ...base.mac,
  notarize: Boolean(
    hasCertificate &&
    process.env.APPLE_ID &&
    process.env.APPLE_APP_SPECIFIC_PASSWORD &&
    process.env.APPLE_TEAM_ID,
  ),
};
if (hasCertificate) {
  delete mac.identity;
  mac.entitlements = '../../build/entitlements.mac.plist';
  mac.entitlementsInherit = '../../build/entitlements.mac.inherit.plist';
}

module.exports = { ...base, forceCodeSigning: true, mac };
