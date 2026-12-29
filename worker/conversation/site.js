// What differs between the sites that use this conversation code (the portfolio, the travel site and Fox & Fern).
import { catalog } from "../catalog.mjs";

// The table with what visitors sent, and how its status changes when an admin or the visitor writes.
export const TABLE = "inquiries";
export const STATUS_AFTER_REPLY = "CASE status WHEN 'new' THEN 'answered' ELSE status END";
export const STATUS_AFTER_ANSWER = "CASE WHEN status IN ('answered', 'closed') THEN 'new' ELSE status END";
export const FROM_NAME = catalog.business.name;
export const SUBJECT = "Your session request";
export const SENT_WITH = `the booking form on ${new URL(catalog.origin).host}`;
// The request's number goes at the end.
export const ADMIN_LINK = `${catalog.origin}/admin/#requests=`;

// The visitors' own list of what they sent, on their account page. received_id in it is the id in TABLE.
export const ACCOUNT_LIST = "session_requests";
export const ACCOUNT_LINK = `${catalog.origin}/account/#replies`;
