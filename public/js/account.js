// Entry point of the account pages. main.js runs first and hands over the content.
import { AccountPage } from "./components/account-page.js";
import { SecuritySettings } from "./components/security-settings.js";

[AccountPage, SecuritySettings].forEach((C) => C.define());
