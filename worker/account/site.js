// What differs between the sites that use this account code (it started on the travel site).
export const SITE_NAME = "Fox & Fern Photography";
// Resend's name for the program that sends the emails.
export const USER_AGENT = "photography-studio";
// Resend's free plan sends 100 emails a day, which booking emails and the owner's other sites share.
// Each kind of account email stops at its own total for the day, so a flood of sign-ups can't use up
// what resets, alerts and bookings need.
export const DAILY_TOTAL = { confirm: 20, reset: 30, alert: 40 };
