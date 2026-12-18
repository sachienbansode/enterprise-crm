-- IB User role — test user for UAT (role itself is created by the app at start-up).
-- Creates niytri.uat.ib.user@yopmail.com with role "IB User" (Investment Banking only) and the SAME password as the existing IB Senior RM test user
-- (copies the stored hash — no password in this script). Safe to re-run. UAT only.
-- Run: psql -f scripts/uat/ib-user-role.sql
INSERT INTO users (name, email, password_hash, auth_type, role, vertical, status, mfa_enabled)
SELECT 'Kavya Iyer', 'niytri.uat.ib.user@yopmail.com', u.password_hash, 'app', 'IB User', 'Investment Banking', 'Active', false
  FROM users u WHERE u.email = 'niytri.uat.ib.srm@yopmail.com'
ON CONFLICT (email) DO UPDATE SET role = 'IB User', vertical = 'Investment Banking', status = 'Active', updated_at = NOW();
SELECT name, email, role, vertical, status FROM users WHERE email = 'niytri.uat.ib.user@yopmail.com';
