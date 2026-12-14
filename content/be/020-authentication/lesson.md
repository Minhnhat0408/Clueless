---
id: be-020-authentication
domain: be
title: "Authentication: verifying identity, storing passwords, MFA"
order: 20
section: Authentication
roadmap: https://roadmap.sh/backend
sources:
  - https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
  - https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
  - https://pages.nist.gov/800-63-4/sp800-63b.html
  - https://www.rfc-editor.org/rfc/rfc9110.html
  - https://argon2-cffi.readthedocs.io/en/stable/api.html
preQuestions:
  - "The database leaks, and the `password` column holds unsalted SHA-256 hashes of the passwords. How long does an attacker with a GPU need to recover most of the weak passwords: years, months, or very quickly?"
  - "A logged-in user calls the API to delete someone else's order. Should the server return 401 or 403?"
---
# Authentication: verifying identity, storing passwords, MFA

## Two different questions

Every request to an API has to answer two questions:

1. **Authentication** (often shortened to **authn**): *who are you?* OWASP defines it as the process of verifying that an individual or entity is who it claims to be.
2. **Authorization** (**authz**): *are you allowed to do this?* This can only be answered once we know who you are.

HTTP mirrors this split exactly (RFC 9110):

- **401 Unauthorized**: the request "lacks valid authentication credentials". The name is misleading, but it's really an *authentication* error. A server sending 401 must include a `WWW-Authenticate` header saying how to authenticate.
- **403 Forbidden**: the server understood the request but refuses it; if credentials were provided, the server considers them "insufficient to grant access". This is an *authorization* error: it knows who you are, but you don't have permission.

A logged-in user deleting someone else's order ⇒ **403**. No token sent, or an expired token ⇒ **401**.

## The mechanism: credential → identity → logged-in state

A **credential** is proof of identity. NIST groups them into three kinds of **factor**:

- *something you know*: a password, a PIN;
- *something you have*: a phone with an OTP app, a security key;
- *something you are*: a fingerprint, a face (biometrics).

Having checked the credential once at login, the server doesn't want to ask for the password on every request. It hands the client a temporary proof, and there are two families of approach:

- **Session (stateful)**: the server creates a random **session id**, stores `session_id → user_id` on the server side (RAM, Redis, DB) and sends the id to the browser, usually in a cookie. Every request sends the id back and the server looks it up. Logging out or locking an account just means deleting that row. Cookie details are in [[be-024-cookie-based-auth|the Cookie-based auth lesson]].
- **Token (usually stateless)**: the server signs a token that already carries the information (user id, expiry), and the client sends it in an `Authorization: Bearer ...` header. The server only needs to check the signature, no lookup, so it scales easily but is hard to revoke before it expires. See [[be-023-token-authentication|Token authentication]] and [[be-021-jwt|JWT]].

When another app needs access *on behalf of* a user (e.g. "Sign in with Google", an app reading your calendar), that's the delegation problem solved by [[be-022-oauth|OAuth]], not logging in with your own system's password.

```mermaid
flowchart TD
  L["POST /login email + password"] --> F["Find user by email"]
  F --> V{"verify password vs hash"}
  V -->|"wrong"| E["401 Login failed - generic message"]
  V -->|"right"| M{"MFA enabled?"}
  M -->|"yes"| O["Ask for a second factor"]
  M -->|"no"| S["Issue session id or token"]
  O --> S
  S --> R["Later requests: send session/token"]
  R --> Z{"Authorization: permitted?"}
  Z -->|"no"| X["403"]
  Z -->|"yes"| OK["200"]
```

## Storing passwords: why not SHA-256

The server **never** stores the original password, nor an encrypted version (two-way encryption can be reversed if the key leaks). It stores a **hash**: a one-way function where computing the hash from the password is easy and computing the password from the hash isn't. At login the server hashes the password just entered and compares it with the stored hash.

But "one-way" isn't enough. Someone who steals the DB doesn't need to reverse the hash; they **guess**: hash each password from a list of common ones and compare. General-purpose hash functions like SHA-256 are designed to be **fast** (great for checksums, see [[be-039-hashing-algorithms|Hashing algorithms]]), so a GPU can try an enormous number of guesses per second: weak passwords fall very quickly. That's why password hashing must use a function that is **deliberately slow** and memory-hungry.

Two layers of defense:

1. **Salt**: a random value, **unique to each password**, mixed in before hashing and stored next to the hash (it doesn't need to be secret). Without a salt, two users with the password `123456` have the same hash, and an attacker can use a precomputed lookup table (rainbow table) and hash once for a million accounts. With a salt, every account must be guessed separately and precomputed tables are useless. Modern libraries generate and manage the salt for you.
2. **Work factor**: a parameter that makes each hash cost time/RAM. A real login hashes only once, so being a little slower (depending on parameters and hardware) is fine; a guesser needs billions of hashes, so the cost multiplies enormously.

Recommendations from the OWASP Password Storage Cheat Sheet (read December 2026):

| Algorithm | When | Minimum configuration |
|---|---|---|
| **Argon2id** | preferred choice | 19 MiB RAM, 2 iterations, parallelism 1 |
| scrypt | when Argon2id isn't available | N = 2^17, r = 8, p = 1 |
| bcrypt | legacy systems | work factor ≥ 10; input max 72 bytes |
| PBKDF2-HMAC-SHA256 | when FIPS-140 compliance is required (the US government crypto standard, often demanded in banking/government) | 600,000 iterations |

Two more details: bcrypt only uses the first 72 bytes of input, so longer passwords need special handling; and a **pepper** is a shared secret stored *outside* the DB (e.g. in a secret manager), an extra layer of defense rather than a replacement for the salt.

### Runnable example

```bash
pip install argon2-cffi
```

```python
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

ph = PasswordHasher()          # defaults: Argon2id, t=3, m=64 MiB, p=4
h1 = ph.hash("hunter2")
h2 = ph.hash("hunter2")
print(h1)
print(h1 == h2)                # False: a new salt every time

ph.verify(h1, "hunter2")       # True
try:
    ph.verify(h1, "hunter3")
except VerifyMismatchError:
    print("wrong password")

if ph.check_needs_rehash(h1):  # parameters stronger than before? rehash at login
    pass
```

Illustrative output (salt and hash are random each time):

```text
$argon2id$v=19$m=65536,t=3,p=4$Zm9vYmFyc2FsdA$7f3k...
False
wrong password
```

The hash string carries **the algorithm, version, parameters (m, t, p) and salt** itself, so `verify` needs no separate salt column, and when you raise the parameters, `check_needs_rehash` tells you an old hash needs redoing (which you can only do when the user logs in, because that's when you have the original password).

## Details login forms often get wrong

- **A generic error message**: return "Login failed; Invalid user ID or password" for both a wrong email and a wrong password. Saying "email does not exist" helps an attacker discover the list of users (**user enumeration**). Response time should also be similar, because answering faster when the email doesn't exist (skipping the hash step) leaks the same information.
- **Password policy** per NIST SP 800-63B (revision 4): passwords used as the only factor must be at least 15 characters (8 if used only alongside MFA); **don't** impose composition rules like "must contain an uppercase letter and a special character"; **don't** force periodic changes (only force a change when there is evidence of compromise); check new passwords against a list of common/breached passwords. OWASP recommends allowing a maximum length of at least 64 characters so passphrases work.

## MFA: why a second factor is worth it

**MFA** (multi-factor authentication) requires two or more factors *of different kinds*. A password can leak through phishing, a breach at another site (users reuse passwords) or guessing; but someone who has your password usually doesn't have your phone or security key. OWASP calls MFA the best defense against the majority of password-related attacks, citing Microsoft's analysis that MFA would have stopped 99.9% of account compromises.

Not every second factor is equal:

- **OTP via SMS**: NIST classifies using the phone network (PSTN) for out-of-band authentication as *restricted*.
- **TOTP** (an app generating 6-digit codes): better than SMS, but users can still be tricked into typing the code into a fake page. NIST states that an authenticator whose output the user must *type in manually* is not considered **phishing-resistant**.
- **Passkey / security key (WebAuthn)**: phishing-resistant because the key only answers the domain it was registered with.

## Summary to explain it back

- Authn = who you are (fails ⇒ 401); authz = what you may do (fails ⇒ 403).
- After login, issue a session (stateful, easy to revoke) or a token (stateless, easy to scale).
- Store passwords with a slow, salted hash: Argon2id first, bcrypt for legacy systems; never bare SHA-256.
- Keep login error messages generic; don't impose character rules or periodic changes.
- MFA stops most account takeovers; passkeys/security keys resist phishing better than OTP.

## Roadmap.sh

> API authentication verifies client identity to ensure only authorized access to resources. Common methods include API keys, OAuth 2.0, JWT, and basic auth. It protects data, prevents unauthorized access, enables usage tracking, and provides granular control over API resources.

— roadmap.sh, Backend Developer Roadmap. Links: [Session-based authentication](https://roadmap.sh/guides/session-based-authentication), [Token authentication](https://roadmap.sh/guides/token-authentication)
