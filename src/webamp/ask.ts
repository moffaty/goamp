/**
 * Questions to the user, in the skin's colors. The system prompt() and
 * confirm() must not be used: the macOS webview has neither, so there the
 * answer is always "no" and the button looks dead.
 */
import { dressPopup, mobileStack } from './retro-ui'
import { isMobile } from '../lib/platform'
import { t } from '../i18n'

const ID = 'goamp-ask'

interface Field {
  label: string
  value?: string
}

/** What a question may say besides its text. */
interface Extra {
  title?: string
  /** Shown big, on a line of its own, to be compared with another screen. */
  code?: string
  /** Under the code. */
  note?: string
  /** The answer "no", when "Cancel" does not say it. */
  no?: string
}

function ask(opts: { question?: string; fields?: Field[]; ok: string } & Extra): Promise<string[] | null> {
  return new Promise((resolve) => {
    const box = document.createElement('dialog')
    box.className = 'goamp-ask'
    dressPopup(box)
    box.style.cssText += 'position:fixed;margin:auto;padding:16px;width:320px;line-height:1.5;max-width:calc(100vw - 16px);box-sizing:border-box;color:var(--gr-text);'

    const form = document.createElement('form')
    form.style.cssText = 'display:flex;flex-direction:column;gap:12px;margin:0;'
    const line = (text: string, css: string) => {
      const el = document.createElement('div')
      el.textContent = text
      el.style.cssText = css
      form.append(el)
      return el
    }
    if (opts.title) line(opts.title, 'color:var(--gr-text);font-size:14px;font-weight:bold;').setAttribute('role', 'heading')
    if (opts.question) {
      const q = document.createElement('div')
      q.id = 'goamp-ask-question'
      q.textContent = opts.question
      box.setAttribute('aria-labelledby', q.id)
      form.append(q)
    }
    if (opts.code) {
      const code = line(
        opts.code,
        'padding:8px;border:1px solid color-mix(in srgb, var(--gr-text) 45%, transparent);background:var(--gr-lcd-bg);color:var(--gr-lcd);font-size:32px;line-height:1.2;letter-spacing:2px;text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums;user-select:text;',
      )
      code.className = 'goamp-ask-code'
    }
    if (opts.note) line(opts.note, 'color:var(--gr-text-2);')
    const inputs = (opts.fields ?? []).map((f) => {
      const label = document.createElement('label')
      label.style.cssText = 'display:flex;flex-direction:column;gap:4px;'
      const input = document.createElement('input')
      input.className = 'gr-input'
      input.value = f.value ?? ''
      label.append(f.label, input)
      form.append(label)
      return input
    })
    if (!opts.question && opts.fields?.length) box.setAttribute('aria-label', opts.fields[0].label)

    const row = document.createElement('div')
    row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;'
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.className = 'gr-btn'
    cancel.textContent = opts.no ?? t('Cancel')
    const ok = document.createElement('button')
    ok.type = 'submit'
    ok.className = 'gr-btn gr-btn--primary'
    ok.textContent = opts.ok
    // Two answers of the same weight.
    if (opts.code) for (const b of [cancel, ok]) b.style.flex = '1'
    row.append(cancel, ok)
    form.append(row)
    box.append(form)

    const finish = (answer: string[] | null) => {
      mobileStack.remove(ID)
      box.remove()
      resolve(answer)
    }
    cancel.addEventListener('click', () => finish(null))
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      finish(inputs.map((i) => i.value.trim()))
    })
    box.addEventListener('cancel', (e) => {
      e.preventDefault()
      finish(null)
    })
    // The windows underneath close on Escape and on clicks outside them, and
    // the player has one-letter hotkeys. None of that is for them.
    box.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        finish(null)
      }
    })
    for (const type of ['mousedown', 'click', 'contextmenu']) {
      box.addEventListener(type, (e) => e.stopPropagation())
    }

    document.body.append(box)
    if (isMobile()) mobileStack.push({ id: ID, close: () => finish(null) })
    if (typeof box.showModal === 'function') box.showModal()
    else box.setAttribute('open', '')
    if (inputs[0]) {
      inputs[0].focus()
      inputs[0].select()
    } else ok.focus()
  })
}

/** One line of text, or null when cancelled or left empty; `ok` names the action. */
export async function askText(label: string, value = '', ok = t('Save')): Promise<string | null> {
  const answer = await ask({ fields: [{ label, value }], ok })
  return answer?.[0] || null
}

/** Several lines at once, or null when cancelled. */
export function askFields(fields: Field[]): Promise<string[] | null> {
  return ask({ fields, ok: t('Save') })
}

/** A yes-or-no question; `yes` names the action. */
export async function askYes(question: string, yes: string, extra: Extra = {}): Promise<boolean> {
  return (await ask({ question, ok: yes, ...extra })) !== null
}
