// Writes schemas/requests.yaml: the API's request schemas converted from the Zod schemas of @revamp/validation, so the
// specification and the API's validation cannot drift apart.
//
//   npm run build:packages            # in Revamp-dev (zod 4 and js-yaml are in its node_modules)
//   NODE_PATH=<Revamp-dev>/node_modules node tools/generate-request-schemas.mjs \
//     <Revamp-dev>/packages/validation/dist/index.js schemas/requests.yaml
//
// Objects that are `.strict()` in Zod get `additionalProperties: false` (the API answers 400 to an unknown field); the
// others accept unknown fields and drop them, so no `additionalProperties` is written for them.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [, , distPath, outPath] = process.argv;
if (!distPath || !outPath) {
  console.error('usage: node generate-request-schemas.mjs <validation dist/index.js> <out.yaml>');
  process.exit(1);
}
const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const validation = await import(resolve(distPath));
// The same zod 4 the schemas were built with (REV-262); zod-to-json-schema writes empty objects for zod 4 schemas
const { z } = createRequire(resolve(distPath))('zod');

const NAMES = [
  'RegisterSchema', 'LoginSchema', 'CreateInvitationSchema', 'JoinInvitationSchema', 'ChangeMemberRoleSchema',
  'CreateLeadSchema', 'GetLeadsQuerySchema', 'TriggerAuditSchema', 'GenerateMvpSchema', 'EditMvpSchema',
  'UpdateMvpTokensSchema', 'MvpVersionParamsSchema', 'ApproveOutreachSchema', 'RejectOutreachSchema',
  'TestEmailOutreachSchema', 'StartDiscoverySchema', 'ImportDiscoverySchema', 'ReverseGeocodeQuerySchema',
  'MvpTrackEventSchema', 'StudioSenderSchema', 'CreatePlatformAuditSchema', 'CreateLotSchema', 'OpenLotSchema',
  'AdminLotsQuerySchema', 'LotListingQuerySchema',
  'CreateInterestSchema', 'InterestIdParamsSchema', 'InterestDemandQuerySchema',
  'LotIdParamsSchema', 'ReservationIdParamsSchema',
  'CreateScanSchema', 'AdminScansQuerySchema', 'SimulationRequestSchema',
  'CreateOwnerCheckSchema', 'OwnerViewTokenParamsSchema', 'CreateOwnerConfirmationSchema', 'OwnerConsentSchema',
  'OwnerWithdrawalTokenSchema', 'ConfirmOwnerAddressSchema', 'AdminPlatformEmailsQuerySchema',
];

const dropOpenObjects = (node) => {
  if (Array.isArray(node)) return node.forEach(dropOpenObjects);
  if (node && typeof node === 'object') {
    if (node.additionalProperties === true) delete node.additionalProperties;
    Object.values(node).forEach(dropOpenObjects);
  }
};

// Rules a transform or refinement applies that JSON Schema cannot express; added as `description`, never as a constraint
const DESCRIPTIONS = {
  'CreateOwnerConfirmation.email':
    'The API trims the address, lowercases it and converts its domain to punycode before it checks it, so surrounding spaces and capital letters are accepted; anything that is not a plain address is refused with 400.',
};

const out = {};
for (const name of NAMES) {
  const schema = z.toJSONSchema(validation[name], { target: 'openapi-3.0', io: 'input', unrepresentable: 'any' });
  if (Object.keys(schema).filter((key) => key !== '$schema').length === 0) throw new Error(`${name} produced an empty schema`);
  delete schema.$schema;
  dropOpenObjects(schema);
  for (const [key, text] of Object.entries(DESCRIPTIONS)) {
    const [schemaName, property] = key.split('.');
    if (schemaName === name.replace(/Schema$/, '')) schema.properties[property].description = text;
  }
  out[name.replace(/Schema$/, '')] = schema;
}

writeFileSync(
  outPath,
  '# Generated from the Zod schemas of @revamp/validation by tools/generate-request-schemas.mjs; do not edit by hand\n' +
    yaml.dump(out, { noRefs: true, lineWidth: 120 }),
);
console.log(`${Object.keys(out).length} request schemas written to ${outPath}`);
