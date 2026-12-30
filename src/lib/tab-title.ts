/**
 * Next.js puts a page's title into the layout's template with
 * `template.replace(/%s/g, title)`, so names people typed need care on both
 * sides of it.
 */

/** A name inside a title template: its own "%s" must not be filled in. */
export function inTitleTemplate(name: string): string {
    return name.replace(/%s/g, "%\u200bs");
}

/** A title that goes into a template: "$$" and "$&" mean something there. */
export function asTemplateValue(title: string): string {
    return title.replace(/\$/g, "$$$$");
}
