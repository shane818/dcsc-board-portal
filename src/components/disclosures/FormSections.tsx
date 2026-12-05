import type { DisclosureFormDef, DisclosureQuestionnaire } from '../../types/database'

/** Optional disclosure-form sections (the DC SCORES form uses them). Each renders
 *  nothing when the form doesn't have that section. */

export function Certifications({ form }: { form: DisclosureFormDef }) {
  if (!form.certifications?.length) return null
  return (
    <div className="mt-5">
      <h3 className="text-sm font-semibold text-gray-900">Certification</h3>
      {form.certifications_intro && <p className="mt-1 text-sm text-gray-700">{form.certifications_intro}</p>}
      <ol className="mt-2 list-decimal space-y-1 pl-6 text-sm text-gray-700">
        {form.certifications.map((c, i) => (
          <li key={i}>{c}</li>
        ))}
      </ol>
    </div>
  )
}

export function QuestionnaireFields({
  q,
  answers,
  setAnswer,
  inputClass,
}: {
  q: DisclosureQuestionnaire
  answers: Record<string, string>
  setAnswer: (k: string, v: string) => void
  inputClass: string
}) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-gray-900">{q.heading}</h2>
      <p className="mt-2 text-sm text-gray-600">{q.intro}</p>
      {q.note && <p className="mt-2 text-xs text-gray-500">{q.note}</p>}
      <ol className="mt-5 space-y-5">
        {q.questions.map((item, i) => {
          const v = answers[item.key]
          const showDetail = !item.yes_no || v === 'yes'
          return (
            <li key={item.key} className="text-sm text-gray-700">
              <p className="whitespace-pre-line">
                <span className="font-semibold text-gray-900">
                  {i + 1}. {item.title}
                </span>{' '}
                {item.text}
              </p>
              {item.yes_no && (
                <div className="mt-2 flex gap-5" role="radiogroup" aria-label={`Part II, question ${i + 1}`}>
                  {(['yes', 'no'] as const).map((opt) => (
                    <label key={opt} className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name={`pq-${item.key}`}
                        checked={v === opt}
                        onChange={() => setAnswer(item.key, opt)}
                      />
                      {opt === 'yes' ? 'Yes' : 'No'}
                    </label>
                  ))}
                </div>
              )}
              {showDetail && (
                <div className="mt-2">
                  {item.detail_label && (
                    <label className="block text-xs font-medium text-gray-600" htmlFor={`pq-${item.key}-detail`}>
                      {item.detail_label}
                    </label>
                  )}
                  <textarea
                    id={`pq-${item.key}-detail`}
                    rows={2}
                    value={answers[`${item.key}_detail`] ?? ''}
                    onChange={(e) => setAnswer(`${item.key}_detail`, e.target.value)}
                    className={`${inputClass} mt-1`}
                  />
                </div>
              )}
              {item.note && <p className="mt-2 text-xs text-gray-500">{item.note}</p>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export function QuestionnaireRecord({ q, answers }: { q: DisclosureQuestionnaire; answers: Record<string, string> }) {
  const a = (k: string) => (answers[k] ?? '').trim()
  return (
    <div>
      <h3 className="font-semibold text-gray-900">{q.heading}</h3>
      <ol className="mt-3 space-y-3">
        {q.questions.map((item, i) => (
          <li key={item.key}>
            <p className="whitespace-pre-line">
              <span className="font-medium text-gray-800">
                {i + 1}. {item.title}
              </span>{' '}
              {item.text}
            </p>
            {item.yes_no && (
              <p className="mt-1">
                Answer: <span className="font-semibold text-gray-900">{a(item.key) === 'yes' ? 'Yes' : a(item.key) === 'no' ? 'No' : '—'}</span>
              </p>
            )}
            {(!item.yes_no || a(item.key) === 'yes') && (
              <p className="mt-1 whitespace-pre-wrap text-gray-600">{a(`${item.key}_detail`) || (item.yes_no ? '—' : 'None')}</p>
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}

export function Definitions({ defs }: { defs: NonNullable<DisclosureFormDef['definitions']> }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-gray-900">{defs.heading}</summary>
      <div className="mt-3 space-y-2 text-sm text-gray-700">
        {defs.items.map((t) => (
          <p key={t.term} className="whitespace-pre-line">
            <dfn className="font-semibold not-italic text-gray-900">“{t.term}”</dfn> {t.text}
          </p>
        ))}
      </div>
      {defs.note && <p className="mt-3 text-sm font-medium text-gray-800">☒ {defs.note}</p>}
    </details>
  )
}
