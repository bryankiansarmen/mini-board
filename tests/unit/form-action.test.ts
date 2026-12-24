import { redirect } from "next/navigation";
import { describe, expect, it } from "vitest";
import { keepTyped } from "@/lib/shared/form-action";
import { SAVE_FAILED } from "@/lib/shared/messages";

function form(title: string) {
  const formData = new FormData();
  formData.set("title", title);
  return formData;
}

describe("keepTyped", () => {
  it("clears the field once saved", async () => {
    const submit = keepTyped(async () => ({}), "title");
    expect(await submit({ error: "Old", typed: "Old" }, form("New"))).toEqual(
      {},
    );
  });

  it("gives the text back when the action refuses it", async () => {
    const submit = keepTyped(async () => ({ error: "Too long." }), "title");
    expect(await submit({}, form("Doing"))).toEqual({
      error: "Too long.",
      typed: "Doing",
    });
  });

  it("gives the text back when the request fails", async () => {
    const submit = keepTyped(async () => {
      throw new TypeError("Failed to fetch");
    }, "title");
    expect(await submit({}, form("Doing"))).toEqual({
      error: SAVE_FAILED,
      typed: "Doing",
    });
  });

  it("lets a redirect through", async () => {
    const submit = keepTyped(async () => redirect("/login"), "title");
    await expect(submit({}, form("Doing"))).rejects.toThrow("NEXT_REDIRECT");
  });
});
