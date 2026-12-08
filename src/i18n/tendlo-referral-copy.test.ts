import { afterEach, expect, it } from "vitest";
import i18n from "./index";
import { uiText } from "./ui-text";

afterEach(async () => { await i18n.changeLanguage("en"); });

it("translates the Tendlo suggestion copy and keeps partner names untranslated", async () => {
  await i18n.changeLanguage("sw");
  expect(uiText("Amount suggested by Tendlo")).toBe("Kiasi kilichopendekezwa na Tendlo");
  expect(uiText("Continue to your loan application")).toBe("Endelea na ombi lako la mkopo");
  await i18n.changeLanguage("lg");
  expect(uiText("Amount suggested by Tendlo")).toContain("Tendlo");
  expect(uiText("Change amount")).toBe("Kyusa omuwendo");
});
