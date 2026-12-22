-- IB User role — test user for UAT (role itself is created by the app at start-up).
-- Creates niytri.uat.ib.user@yopmail.com with role "IB User" (Investment Banking only) and the SAME password as the existing IB Senior RM test user
-- (copies the stored hash — no password in this script). Safe to re-run. UAT only.
-- Run: psql -f scripts/uat/ib-user-role.sql
INSERT INTO users (name, email, password_hash, auth_type, role, vertical, status, mfa_enabled)
SELECT 'Kavya Iyer', 'niytri.uat.ib.user@yopmail.com', u.password_hash, 'app', 'IB User', 'Investment Banking', 'Active', false
  FROM users u WHERE u.email = 'niytri.uat.ib.srm@yopmail.com'
ON CONFLICT (email) DO UPDATE SET role = 'IB User', vertical = 'Investment Banking', status = 'Active', updated_at = NOW();
SELECT name, email, role, vertical, status FROM users WHERE email = 'niytri.uat.ib.user@yopmail.com';

-- IB desk roles — one test user per desk (role sees only that desk); same password as the IB Senior RM test user. Safe to re-run.
INSERT INTO users (name, email, password_hash, auth_type, role, vertical, status, mfa_enabled)
SELECT v.name, v.email, u.password_hash, 'app', v.role, 'Investment Banking', 'Active', false
  FROM users u, (VALUES
    ('Rohan Mehta',  'niytri.uat.ib.eq@yopmail.com',   'IB Equity Fundraising User'),
    ('Isha Kapoor',  'niytri.uat.ib.debt@yopmail.com', 'IB Debt Syndication User'),
    ('Vikram Rao',   'niytri.uat.ib.re@yopmail.com',   'IB Real Estate Debt User'),
    ('Meera Sinha',  'niytri.uat.ib.ecm@yopmail.com',  'IB ECM User')) AS v(name, email, role)
 WHERE u.email = 'niytri.uat.ib.srm@yopmail.com'
ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role, vertical = 'Investment Banking', status = 'Active', updated_at = NOW();
SELECT name, email, role FROM users WHERE email LIKE 'niytri.uat.ib.%@yopmail.com' ORDER BY email;
