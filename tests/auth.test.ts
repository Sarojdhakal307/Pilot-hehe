import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword, validateEmail, validatePassword } from "../src/server/auth";

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const h1 = await hashPassword("correct horse battery");
    const h2 = await hashPassword("correct horse battery");
    expect(h1).toMatch(/^scrypt\$/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("correct horse battery", h1)).toBe(true);
    expect(await verifyPassword("correct horse batterY", h1)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
  it("validates input", () => {
    expect(validatePassword("short")).toBeNull();
    expect(validatePassword("longenough")).toBe("longenough");
    expect(validateEmail(" Pilot@Example.com ")).toBe("pilot@example.com");
    expect(validateEmail("not-an-email")).toBeNull();
  });
});
