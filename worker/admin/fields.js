// Checks shared by the admin page's forms.
import { FieldError, tidyText } from "../account/http.js";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// "" when nothing was picked.
export function checkDay(value, field) {
  const day = String(value ?? "");
  if (!day) return "";
  const date = new Date(`${day}T00:00:00Z`);
  if (!DAY_PATTERN.test(day) || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(day)) throw new FieldError(field, "Pick a real date.");
  return day;
}

export function neededDay(value, field) {
  const day = checkDay(value, field);
  if (!day) throw new FieldError(field, "Pick a date.");
  return day;
}

// Runs one of the checks in account/http.js, and says which field it was about.
export function inField(field, check) {
  try {
    return check();
  } catch (error) {
    throw new FieldError(field, error.message);
  }
}

export const lineIn = (field, value, maxLength, what) => inField(field, () => tidyText(value, maxLength, what));

// Text with line breaks, which may be empty.
export function longText(field, value, maxLength) {
  const text = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (text.length > maxLength) throw new FieldError(field, `Keep it to ${maxLength.toLocaleString("en-US")} characters.`);
  return text;
}
