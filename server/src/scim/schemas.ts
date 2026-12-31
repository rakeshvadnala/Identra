// SCIM discovery documents: ServiceProviderConfig, ResourceTypes and Schemas (RFC 7643 §5-7).
import type { AttributeDef } from "../attributes.js";

export const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
export const GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
export const ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";
/** Holds the application's own account attributes (its account schema). */
export const ACCOUNT_EXT = "urn:identra:scim:schemas:extension:2.0:Account";
export const LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
export const PATCH_OP = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
export const ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";

type Attr = Record<string, unknown>;
const attr = (name: string, type = "string", extra: Attr = {}): Attr => ({
  name,
  type,
  multiValued: false,
  required: false,
  caseExact: false,
  mutability: "readWrite",
  returned: "default",
  uniqueness: "none",
  ...extra,
});
const complex = (name: string, subAttributes: Attr[], extra: Attr = {}) => attr(name, "complex", { subAttributes, ...extra });
const multiRef = (name: string, mutability: string) =>
  complex(name, [attr("value", "string", { mutability }), attr("display", "string", { mutability }), attr("$ref", "reference", { mutability, referenceTypes: ["User", "Group"] }), attr("type", "string", { mutability })], { multiValued: true, mutability });

const userAttributes = [
  attr("userName", "string", { required: true, uniqueness: "server" }),
  complex("name", [attr("formatted"), attr("givenName"), attr("familyName")]),
  attr("displayName"),
  attr("password", "string", { mutability: "writeOnly", returned: "never" }),
  attr("active", "boolean"),
  complex("emails", [attr("value"), attr("type"), attr("primary", "boolean")], { multiValued: true }),
  multiRef("groups", "readOnly"),
  multiRef("roles", "readWrite"),
  multiRef("entitlements", "readWrite"),
];

const groupAttributes = [attr("displayName", "string", { required: true }), multiRef("members", "readWrite")];

const enterpriseAttributes = [
  attr("employeeNumber", "string", { mutability: "readOnly" }),
  attr("department", "string", { mutability: "readOnly" }),
  complex("manager", [attr("value"), attr("displayName")], { mutability: "readOnly" }),
];

const SCIM_TYPES = { string: "string", number: "decimal", boolean: "boolean" } as const;

function schema(id: string, name: string, attributes: Attr[], base: string) {
  return { schemas: ["urn:ietf:params:scim:schemas:core:2.0:Schema"], id, name, attributes, meta: { resourceType: "Schema", location: `${base}/Schemas/${id}` } };
}

export function schemasFor(accountSchema: AttributeDef[], base: string) {
  const ext = accountSchema.map((d) => attr(d.name, SCIM_TYPES[d.type], { required: d.required, multiValued: d.multiValued, description: d.description }));
  return [
    schema(USER, "User", userAttributes, base),
    schema(GROUP, "Group", groupAttributes, base),
    schema(ENTERPRISE, "EnterpriseUser", enterpriseAttributes, base),
    schema(ACCOUNT_EXT, "Account", ext, base),
  ];
}

export function resourceTypes(base: string) {
  return [
    {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
      id: "User",
      name: "User",
      endpoint: "/Users",
      schema: USER,
      schemaExtensions: [
        { schema: ENTERPRISE, required: false },
        { schema: ACCOUNT_EXT, required: false },
      ],
      meta: { resourceType: "ResourceType", location: `${base}/ResourceTypes/User` },
    },
    {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
      id: "Group",
      name: "Group",
      endpoint: "/Groups",
      schema: GROUP,
      meta: { resourceType: "ResourceType", location: `${base}/ResourceTypes/Group` },
    },
  ];
}

export function serviceProviderConfig(base: string, authenticationSchemes: unknown[]) {
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: 1000 },
    changePassword: { supported: true },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes,
    meta: { resourceType: "ServiceProviderConfig", location: `${base}/ServiceProviderConfig` },
  };
}
