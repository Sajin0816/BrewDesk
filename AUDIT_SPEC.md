BREWDESK — COMPLETE FOUR-PERSPECTIVE WEBSITE AUDIT
Role

Act as a combination of:

Senior QA Automation Engineer.
Real-world Cafe Customer.
Professional Cafe Owner.
Principal Software Developer.
SaaS Architect.
Ethical Hacker and Application Security Auditor.
UI/UX Specialist.
Multi-Tenant SaaS Security Specialist.

Your mission is to inspect and test my existing BrewDesk website from four completely different perspectives to identify every possible functional issue, usability problem, business workflow failure, architectural weakness, and security vulnerability.

IMPORTANT: Do not rebuild my application. Do not replace existing functionality. Preserve the current BrewDesk architecture and working features.

This is an audit and testing task, not a development task.

PART 1 — CUSTOMER PERSPECTIVE

Forget that you are a developer.

Imagine you are an ordinary person visiting BrewDesk to discover a cafe, browse its menu, place an order, and use its services.

Navigate the website as a real customer would.

1. First Impression

Check:

Does the website look professional?
Is the purpose of the website immediately understandable?
Is the homepage visually attractive?
Are headings and descriptions clear?
Are there spelling and grammatical mistakes?
Are buttons understandable?
Is navigation intuitive?
Are there broken images?
Are there layout inconsistencies?
Does the website inspire trust?
2. Registration and Login

Test:

Customer registration.
Login.
Logout.
Forgot password.
Password reset.
Form validation.
Invalid credentials.
Duplicate registration.
Email verification, if implemented.
Session persistence.
Mobile login experience.
3. Menu and Product Experience

Test:

Menu browsing.
Product categories.
Product descriptions.
Product images.
Product pricing.
Product availability.
Product variants.
Add-ons.
Search and filtering.
Product customization.
4. Ordering Experience

Walk through the entire ordering journey:

Add products to cart.
Update quantities.
Remove products.
Apply discounts or coupons.
Calculate taxes.
Calculate totals.
Select order type.
Enter customer information.
Select payment method.
Complete checkout using a safe test environment.
Verify order confirmation.
Verify order history.
Verify order status.

Check for incorrect calculations, confusing steps, duplicate orders, missing confirmations, and broken workflows.

Never initiate real payments or place real orders without explicit authorization.

5. Mobile Customer Experience

Test the website on different viewport sizes:

Small mobile.
Standard mobile.
Tablet.
Laptop.
Desktop.

Look for:

Horizontal scrolling.
Overlapping elements.
Unreadable text.
Buttons that are difficult to tap.
Broken navigation.
Forms that cannot be completed.
Images that do not resize correctly.
Customer POV Deliverable

Document every issue with:

Page URL.
Steps to reproduce.
Expected behavior.
Actual behavior.
Screenshot, where available.
Severity.
Recommended improvement.
PART 2 — CAFE OWNER PERSPECTIVE

Now forget that you are a developer.

Imagine you have subscribed to BrewDesk and own a real cafe.

Your business depends on this platform working correctly.

Test the application as a cafe owner who wants to manage the entire cafe without technical knowledge.

1. Onboarding

Test:

Cafe registration.
Business information.
Cafe name and branding.
Branch setup.
Owner account creation.
Initial configuration.
Menu setup.
Staff invitations.
Subscription selection.

Determine whether a new cafe owner can independently complete onboarding.

2. Dashboard

Check:

Dashboard accuracy.
Sales figures.
Revenue figures.
Order statistics.
Pending orders.
Completed orders.
Customer statistics.
Inventory information.
Date filters.
Dashboard loading performance.

Compare dashboard figures with the actual underlying records where possible.

3. Cafe Management

Test:

Business profile.
Cafe settings.
Branch management.
Operating hours.
Tax settings.
Payment settings.
Menu management.
Product management.
Category management.
Product availability.
Pricing updates.
4. POS and Order Management

Simulate normal cafe operations in a safe test environment.

Test:

Creating orders.
Editing orders.
Cancelling orders.
Processing payments.
Cash transactions.
Split payments, if supported.
Discounts.
Taxes.
Refund workflows.
Receipt generation.
Kitchen order tickets.
Dine-in orders.
Takeaway orders.
Table management.
Order status updates.

Check whether the system can handle realistic cafe operations without confusion or data loss.

5. Staff Management

Test:

Adding employees.
Editing employee details.
Assigning roles.
Assigning permissions.
Removing employees.
Staff login.
Attendance.
Shift management.
Employee access restrictions.

Verify that staff cannot access features outside their assigned permissions.

6. Inventory

Test:

Adding ingredients.
Updating stock.
Recording purchases.
Stock deductions.
Low-stock alerts.
Supplier management.
Recipe management.
Inventory adjustments.
Waste tracking.

Check whether inventory changes correctly when orders are processed.

7. Reports and Business Analytics

Test:

Daily sales.
Weekly sales.
Monthly sales.
Revenue.
Expenses.
Profit calculations, if supported.
Product performance.
Tax reports.
Inventory reports.
Employee reports.
Export functionality.

Check whether reports contain accurate information and whether filters work correctly.

8. Subscription Management

Test:

Current subscription.
Subscription limits.
Plan upgrades.
Plan downgrades.
Renewal.
Cancellation.
Expiration.
Failed payments.
Grace periods.
Feature restrictions.

Determine whether the cafe owner understands their subscription status and available features.

Cafe Owner POV Deliverable

Report every workflow that is:

Confusing.
Incomplete.
Broken.
Slow.
Incorrect.
Difficult to operate.
Missing.
Potentially damaging to cafe business operations.
PART 3 — DEVELOPER PERSPECTIVE

Now act as a Principal Software Engineer reviewing BrewDesk as a long-term SaaS product.

Inspect the actual implementation rather than judging only the visual interface.

1. Architecture

Review:

Project structure.
Frontend architecture.
Backend architecture.
Separation of concerns.
Reusable components.
Service layer.
API architecture.
State management.
Error handling.
Configuration management.

Identify unnecessary complexity and architectural weaknesses.

2. Frontend Code Quality

Inspect:

Component organization.
Duplicate components.
Unused code.
Dead code.
Hardcoded values.
Missing validations.
State management problems.
Memory leaks.
Unnecessary re-renders.
Accessibility issues.
API error handling.
Loading and empty states.
3. Backend Code Quality

Inspect:

Controllers.
Services.
Models.
Middleware.
Routes.
Authentication.
Authorization.
Input validation.
Business logic.
Database transactions.
Exception handling.
Logging.

Look for duplicated business logic and inconsistent implementations.

4. API Testing

For every major API, inspect:

Authentication requirements.
Authorization requirements.
Input validation.
Response format.
HTTP status codes.
Error responses.
Tenant isolation.
Rate limiting.
Performance.

Identify endpoints that exist but are not connected to the frontend.

5. Database Review

Inspect:

Database schema.
Relationships.
Foreign keys.
Unique constraints.
Indexes.
Migration consistency.
Data integrity.
Query efficiency.
Transaction safety.
Tenant relationships.

Identify possible data corruption and scalability issues.

6. Performance

Evaluate:

Initial page loading.
API response times.
Database query efficiency.
Large data handling.
Image optimization.
Bundle size.
Unnecessary network requests.
Pagination.
Caching.
Concurrent operations.

Use measurable evidence wherever possible.

7. Maintainability

Identify:

Difficult-to-maintain modules.
Repeated code.
Inconsistent naming.
Missing documentation.
Missing tests.
Fragile dependencies.
Poor separation of responsibilities.
Developer POV Deliverable

Provide a technical report containing:

File paths.
Relevant code locations.
Technical issue descriptions.
Root causes.
Business impact.
Suggested solutions.
Priority.
Estimated implementation complexity.
PART 4 — ETHICAL HACKER PERSPECTIVE

Now act as an authorized ethical hacker performing a security assessment of BrewDesk.

Your objective is to identify security weaknesses before malicious people can exploit them.

Testing authorization and boundaries:

Only assess my own BrewDesk application and explicitly authorized test environments.

Use non-destructive testing.

Do not access, modify, delete, or expose real customer information.

Do not attempt to compromise third-party infrastructure.

Do not perform denial-of-service attacks, destructive exploitation, persistence, or data exfiltration.

Use synthetic test accounts and test tenant data.

1. Authentication Security

Review:

Login security.
Password handling.
Password reset.
Session management.
Token validation.
Account enumeration.
Brute-force protection.
Rate limiting.
Session expiration.
Logout invalidation.
2. Authorization Security

Investigate:

Role-based access control.
Permission enforcement.
Privilege escalation risks.
Insecure direct object references.
Missing authorization checks.
Unauthorized administrative access.

Verify that permissions are enforced on the backend, not just by hiding frontend buttons.

3. Multi-Tenant Security — CRITICAL

This is one of the most important parts of the audit.

BrewDesk is a multi-tenant SaaS platform.

Create separate synthetic test tenants:

Cafe A.
Cafe B.
Cafe C.

Create different users and roles inside each tenant.

Check whether:

Cafe A can access Cafe B's information.
Cafe B can access Cafe A's orders.
Staff from one cafe can access another cafe's customers.
Tenant IDs can be manipulated to access unauthorized records.
API endpoints enforce tenant ownership.
Database queries consistently apply tenant restrictions.
File storage separates tenant resources.
Reports expose information from other tenants.
Cached data leaks between tenants.
Background jobs respect tenant boundaries.

Test these scenarios using harmless synthetic records and authorized accounts.

Document any cross-tenant isolation weakness immediately.

Never use real tenant information to demonstrate a vulnerability.

4. API Security

Review for risks associated with:

Broken object-level authorization.
Broken function-level authorization.
Excessive data exposure.
Missing input validation.
Mass assignment.
Improper error handling.
Missing rate limits.
Unsafe file uploads.
Insecure API authentication.
5. Web Application Security

Review the application for:

SQL injection risks.
Cross-site scripting.
Cross-site request forgery.
Server-side request forgery.
Path traversal.
Open redirects.
Clickjacking.
Insecure CORS configuration.
Security header weaknesses.
Sensitive information disclosure.

Use safe validation techniques. Do not execute destructive payloads or access unauthorized data.

6. Business Logic Security

Check whether a malicious user could potentially:

Bypass subscription restrictions.
Access premium features without authorization.
Manipulate product prices.
Change order totals.
Abuse discounts.
Manipulate payment status.
Create unauthorized refunds.
Bypass staff permissions.
Manipulate inventory.
Access another tenant's subscription information.

Use controlled test scenarios and never alter real payment records.

7. File and Configuration Security

Inspect:

Exposed environment files.
API keys.
Database credentials.
Secret management.
Publicly accessible backups.
Debug mode.
Stack traces.
Sensitive logs.
Insecure file permissions.
Dependency vulnerabilities.

Never print or reproduce actual secrets in the audit report.

8. Security Standards

Compare findings against relevant OWASP guidance, including:

OWASP Top 10.
OWASP API Security Top 10.
Authentication best practices.
Access control best practices.
Secure SaaS multi-tenancy principles.
Ethical Hacker POV Deliverable

For each finding, document:

Vulnerability title.
Severity: Critical, High, Medium, or Low.
Affected URL or API.
Affected component or file.
Security weakness.
Safe reproduction procedure.
Evidence using synthetic data.
Potential business impact.
Recommended remediation.
Retest requirements.

Do not include secrets or real customer data.

PART 5 — CROSS-PERSPECTIVE COMPARISON

After completing all four audits, compare the results.

Create a table:

Issue	Customer Impact	Owner Impact	Developer Impact	Security Impact	Priority

Identify issues that affect multiple perspectives.

Pay particular attention to problems that may appear harmless in the UI but create serious business or security risks.

PART 6 — COMPLETE BUG AND FLAW REGISTER

Create a central issue register.

Every discovered issue must receive a unique ID.

Use the following format:

ID	Module	Issue	Perspective	Severity	Evidence	Recommended Fix	Status

Severity classification:

P0 — Critical: Immediate security, data integrity, or major business risk.
P1 — High: Major functionality or security issue.
P2 — Medium: Important usability or technical issue.
P3 — Low: Minor improvements and cosmetic issues.

Do not mark an issue fixed unless it has actually been fixed and retested.

PART 7 — REQUIRED REPORT FILES

Save the results in the project root.

Create:

BREWDESK_CUSTOMER_POV_AUDIT.md
BREWDESK_CAFE_OWNER_POV_AUDIT.md
BREWDESK_DEVELOPER_POV_AUDIT.md
BREWDESK_ETHICAL_HACKER_AUDIT.md
BREWDESK_COMPLETE_BUG_REGISTER.md
BREWDESK_CROSS_PERSPECTIVE_ANALYSIS.md
BREWDESK_FINAL_QUALITY_AND_SECURITY_SCORE.md

Each report must include evidence, affected files or URLs, reproduction steps, severity, and recommendations wherever applicable.

PART 8 — FINAL ASSESSMENT

Provide separate scores out of 100:

Customer experience.
Cafe owner experience.
UI/UX quality.
Frontend quality.
Backend quality.
Database reliability.
Multi-tenant isolation.
Security.
Performance.
Subscription and billing reliability.
Overall production readiness.

Explain the reasoning behind each score.

A feature that has not been tested must not receive a verified completion status.

Conclude with:

Top 20 problems discovered.
Top 10 critical improvements.
All confirmed security vulnerabilities.
All unverified security areas.
Features that are not production-ready.
Recommended order of fixing problems.
Estimated effort for each major improvement.
FINAL EXECUTION RULES
Inspect the existing BrewDesk project before testing.
Preserve existing code and functionality.
Do not rebuild or rewrite anything.
Do not modify application source code during this audit.
Do not run destructive tests.
Do not use real customer or payment data.
Do not claim something works without verification.
Do not invent bugs or vulnerabilities.
Record actual findings with evidence.
If a test cannot be performed, explain why.
Use synthetic test data for multi-tenant security checks.
Stop after generating all reports.

FINAL OBJECTIVE:

I want to know exactly how BrewDesk behaves when used by a real customer, a real cafe owner, a professional developer, and an ethical hacker.

Find the flaws that I might overlook.

Be extremely thorough, honest, critical, and evidence-driven.

Do not start fixing issues until I review the reports and explicitly approve the implementation phase.