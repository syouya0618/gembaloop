# ADR 0013 — One organisation per installation

## Context

Larger organisations may want to separate data by department or by customer. Multi-tenancy adds an authorization
dimension to every query and is easy to get wrong.

## Decision

V1 serves **one workspace per installation** (`workspace` table has exactly one row). There are no departments or
tenants; every signed-in user sees the workspace's sessions according to their role. Teams that need hard separation
run separate installations/databases (cheap with the embedded driver or one PostgreSQL database each).

## Consequences

No cross-tenant data leak class exists in V1. If multi-workspace support is added later, the workspace id must become
part of every RLS policy and unique index (documented as an extension point).
