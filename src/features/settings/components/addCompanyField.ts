/** The Companies card's add field, so the Settings header's "Add company" button can jump to it. */
export const ADD_COMPANY_INPUT_ID = 'add-company';

/** Scrolls to the add field and puts the cursor in it. */
export function focusAddCompany() {
    const input = document.getElementById(ADD_COMPANY_INPUT_ID) as HTMLInputElement | null;
    if (!input) return;
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input.focus({ preventScroll: true });
}
