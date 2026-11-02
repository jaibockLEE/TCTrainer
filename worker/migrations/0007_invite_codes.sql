-- Invite links (additive). groups.code_enc: the current join code encrypted at rest (AES-GCM, key derived from
-- AUTH_SECRET; format "v1.<iv>.<ciphertext>", see worker/board/vault.ts) so an admin can re-copy the invite link later.
-- groups.code_hash stays the thing joins are verified against. NULL = no encrypted copy (groups made before this
-- migration, or no usable AUTH_SECRET): the admin rotates the code once to get a shareable link.
-- (0006 is reserved for the focus feature on another branch; migration numbers only need to sort, gaps are fine.)
ALTER TABLE groups ADD COLUMN code_enc TEXT;
