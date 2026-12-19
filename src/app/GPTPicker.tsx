import { t } from '../../shared/i18n'
import { ChevronDown } from 'lucide-react'
import { resolveGPT } from '../../shared/gpt'
import type { GPTChoice, GPTModel } from '../../shared/model'

const efforts: Record<string, [string, string]> = {
  none: ['없음', 'None'],
  minimal: ['최소', 'Minimal'],
  low: ['낮음', 'Low'],
  medium: ['보통', 'Medium'],
  high: ['높음', 'High'],
  xhigh: ['매우 높음', 'Extra high'],
  ultra: ['초고강도', 'Ultra'],
  persistent: ['지속', 'Persistent'],
  max: ['최대', 'Max'],
}

export function effortLabel(effort: string, includeId = false) {
  const labels = Object.hasOwn(efforts, effort) && efforts[effort]
  if (!labels) return effort
  const label = t(...labels)
  return includeId && label.toLowerCase() !== effort ? label + ' · ' + effort : label
}

type GPTPickerProps = {
  label: string
  models: GPTModel[]
  defaults?: GPTChoice
  choice?: GPTChoice
  requiresVision?: boolean
  onChange: (next: GPTChoice) => void
}

export function GPTPicker({ label, models, defaults, choice, requiresVision, onChange }: GPTPickerProps) {
  const inherited = resolveGPT(models, defaults)
  const current = resolveGPT(models, defaults, choice)
  const base = models.find((m) => m.id === inherited.model)
  const model = models.find((m) => m.id === current.model)
  const missing = models.length > 0 && !model
  const unsupported = requiresVision && model?.vision === false
  const effort = model?.efforts.includes(choice?.effort ?? '') ? choice?.effort : undefined
  const defaultEffort = resolveGPT(models, defaults, { model: choice?.model }).effort

  function selectModel(id: string) {
    const next = id ? models.find((m) => m.id === id) : base
    onChange({
      model: id || undefined,
      effort: effort && next?.efforts.includes(effort) ? effort : undefined,
    })
  }

  return (
    <div className="gpt-picker nodrag nopan nowheel">
      <label>
        {t('GPT 모델', 'GPT model')}
        <span className="gpt-field">
          <select
            aria-label={label + t(' 모델', ' model')}
            aria-invalid={missing || unsupported || undefined}
            disabled={!models.length}
            title={model?.label ?? current.model}
            value={models.length ? (choice?.model ?? '') : ''}
            onChange={(e) => selectModel(e.target.value)}
          >
            <option value="" disabled={!base || (requiresVision && !base.vision)}>
              {base
                ? t('기본 · ', 'Default · ') + base.label
                : models.length
                  ? t('기본 모델 사용 불가', 'Default unavailable')
                  : t('연결 필요', 'Connect first')}
            </option>
            {missing && choice?.model && (
              <option value={choice.model} disabled>
                {t('사용 불가 · ', 'Unavailable · ')}
                {choice.model}
              </option>
            )}
            {models.map(({ id, label, vision }) => (
              <option key={id} value={id} disabled={requiresVision && !vision}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </span>
      </label>
      <label>
        {t('추론 강도', 'Reasoning effort')}
        <span className="gpt-field">
          <select
            aria-label={label + t(' 추론 강도', ' reasoning effort')}
            disabled={!model?.efforts.length}
            title={current.effort}
            value={effort ?? ''}
            onChange={(e) => onChange({ ...choice, effort: e.target.value || undefined })}
          >
            <option value="">
              {defaultEffort
                ? (choice?.model ? t('자동 · ', 'Auto · ') : t('기본 · ', 'Default · ')) +
                  effortLabel(defaultEffort)
                : t('선택 불가', 'Unavailable')}
            </option>
            {model?.efforts.map((value) => (
              <option key={value} value={value} title={value}>
                {effortLabel(value)}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </span>
      </label>
      {missing && (
        <small>
          {t(
            current.model + ' 모델을 사용할 수 없습니다. 다른 모델을 선택하세요.',
            current.model + ' is unavailable. Choose another model.',
          )}
        </small>
      )}
      {unsupported && (
        <small>
          {t('이미지 입력을 지원하는 모델을 선택하세요.', 'Choose a model that supports image input.')}
        </small>
      )}
    </div>
  )
}
