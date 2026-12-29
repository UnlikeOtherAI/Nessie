export const composeBodyText = field => field.evaluate(element =>
  element.isContentEditable ? element.innerText : element.value)

// The textbox contains only the next address being typed. Existing recipients
// are chips, each with its own remove button next to the address.
export const composeRecipients = field => field.evaluate(input =>
  Array.from(input.parentElement.querySelectorAll('button'), button => button.previousElementSibling.textContent).join(', '))
