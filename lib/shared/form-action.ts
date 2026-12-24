import { unstable_rethrow } from "next/navigation";
import { SAVE_FAILED } from "@/lib/shared/messages";

export type TypedFormState = {
  error?: string;
  // What to put back in the field, which React resets after each submission.
  typed?: string;
};

// Wraps the Server Action of a form with a single text field, for
// useActionState. A failure gives the typed text back, also when the request
// itself fails, which would otherwise replace the page with its error page.
export function keepTyped(
  action: (
    prevState: { error?: string },
    formData: FormData,
  ) => Promise<{ error?: string }>,
  field: string,
) {
  return async (
    _prevState: TypedFormState,
    formData: FormData,
  ): Promise<TypedFormState> => {
    const typed = String(formData.get(field) ?? "");
    try {
      const { error } = await action({}, formData);
      return error ? { error, typed } : {};
    } catch (error) {
      unstable_rethrow(error);
      return { error: SAVE_FAILED, typed };
    }
  };
}
