/// <reference path="../pb_data/types.d.ts" />
// Security and privacy hardening (2026-12-10):
//
// - Require a signed-in, approved member on uploads, change_requests and tree_members self-reads:
//   in PocketBase, @request.auth.id is "" when signed out, so `owner = @request.auth.id` matched
//   trashed uploads (owner = "") and `author = @request.auth.id` matched requests whose author
//   was deleted (author = ""), and declined accounts could still read their own past snapshots.
// - Restrict self-registration (users.createRule) to signed-out visitors (@request.auth.id = ""),
//   and scope auth/email rate limits to all audiences ("") instead of only "@guest", so a single
//   throwaway pending account cannot bypass the limits. (Admins' reset button uses /api/sft/send-reset.)
// - Block users from modifying their own hidden unsub_key (or emailVisibility) via self-update,
//   and enforce a strict alphanumeric pattern on unsub_key.

const APPROVED = '@request.auth.collectionName = "users" && @request.auth.status = "approved"'
const ADMIN = APPROVED + ' && @request.auth.role = "admin"'
const SELF_APPROVED = '@request.auth.id != "" && ' + APPROVED

const PREV_SELF_FIELDS = ["status", "role", "person", "person_status", "reviewed_at", "reviewed_by", "last_seen", "welcomed_at"]
const NEW_SELF_FIELDS = [...PREV_SELF_FIELDS, "unsub_key", "emailVisibility"]
const selfRule = (fields, requireAuth) =>
  "(" + (requireAuth ? '@request.auth.id != "" && ' : "") + "id = @request.auth.id && "
  + fields.map((f) => `@request.body.${f}:isset = false`).join(" && ")
  + ") || (" + ADMIN + ")"

const LABELS = ["users:create", "*:requestPasswordReset", "*:requestVerification", "*:authWithOAuth2", "*:requestEmailChange"]
const NEW_LIMITS = [
  { label: "users:create", audience: "", duration: 3600, maxRequests: 5 },
  { label: "*:requestPasswordReset", audience: "", duration: 900, maxRequests: 5 },
  { label: "*:requestVerification", audience: "", duration: 900, maxRequests: 5 },
  { label: "*:authWithOAuth2", audience: "", duration: 60, maxRequests: 20 },
  { label: "*:requestEmailChange", audience: "", duration: 3600, maxRequests: 3 },
]
const OLD_LIMITS = [
  { label: "*:authWithOAuth2", audience: "@guest", duration: 60, maxRequests: 20 },
  { label: "users:create", audience: "@guest", duration: 3600, maxRequests: 5 },
  { label: "*:requestPasswordReset", audience: "@guest", duration: 900, maxRequests: 5 },
  { label: "*:requestVerification", audience: "@guest", duration: 900, maxRequests: 5 },
]
const plain = (r) => ({ label: r.label, audience: r.audience, duration: r.duration, maxRequests: r.maxRequests })

migrate((app) => {
  const uploads = app.findCollectionByNameOrId("uploads")
  uploads.listRule = `(${SELF_APPROVED} && owner = @request.auth.id && purpose = "pending") || (${ADMIN})`
  uploads.viewRule = uploads.listRule
  app.save(uploads)

  const requests = app.findCollectionByNameOrId("change_requests")
  requests.listRule = `(${SELF_APPROVED} && author = @request.auth.id) || (${ADMIN})`
  requests.viewRule = requests.listRule
  app.save(requests)

  const members = app.findCollectionByNameOrId("tree_members")
  members.listRule = `(${SELF_APPROVED} && user = @request.auth.id) || (${ADMIN})`
  members.viewRule = members.listRule
  app.save(members)

  const users = app.findCollectionByNameOrId("users")
  users.listRule = `(@request.auth.id != "" && id = @request.auth.id) || (${ADMIN})`
  users.viewRule = users.listRule
  users.createRule = '@request.auth.id = ""'
  users.updateRule = selfRule(NEW_SELF_FIELDS, true)
  const unsub = users.fields.getByName("unsub_key")
  if (unsub) unsub.pattern = "^[a-z0-9]{24,64}$"
  app.save(users)

  const s = app.settings()
  s.rateLimits.rules = [...NEW_LIMITS, ...s.rateLimits.rules.map(plain).filter((r) => !LABELS.includes(r.label))]
  app.save(s)
}, (app) => {
  const uploads = app.findCollectionByNameOrId("uploads")
  uploads.listRule = `owner = @request.auth.id || (${ADMIN})`
  uploads.viewRule = uploads.listRule
  app.save(uploads)

  const requests = app.findCollectionByNameOrId("change_requests")
  requests.listRule = `author = @request.auth.id || (${ADMIN})`
  requests.viewRule = requests.listRule
  app.save(requests)

  const members = app.findCollectionByNameOrId("tree_members")
  members.listRule = `user = @request.auth.id || (${ADMIN})`
  members.viewRule = members.listRule
  app.save(members)

  const users = app.findCollectionByNameOrId("users")
  users.listRule = `id = @request.auth.id || (${ADMIN})`
  users.viewRule = users.listRule
  users.createRule = ""
  users.updateRule = selfRule(PREV_SELF_FIELDS, false)
  const unsub = users.fields.getByName("unsub_key")
  if (unsub) unsub.pattern = ""
  app.save(users)

  const s = app.settings()
  s.rateLimits.rules = [...OLD_LIMITS, ...s.rateLimits.rules.map(plain).filter((r) => !LABELS.includes(r.label))]
  app.save(s)
})
