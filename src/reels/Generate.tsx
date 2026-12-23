import { useState } from 'react'
import { Check, ScanFace, PersonStanding, X } from 'lucide-react'
import { t } from '../../shared/i18n'
import {
  reelModes,
  traits,
  type ReelMedia,
  type ReelMode,
  type ReelPlan,
  type ReelEngine,
} from '../../shared/reels'
import { PhotoPicker, Thumb, type PhotoSource } from '../character/PhotoPicker'
import '../character/studio.css'
import { applyProfile, pickPhoto, type GenerationForm } from './draft'
import { TimeInput, clock } from './Preview'

export const costLabel = (amount: number) => '$' + (amount / 1000).toFixed(amount % 10 ? 3 : 2)
export const modeLabel = (mode: ReelMode) =>
  ({
    motion: t('동작 적용', 'Motion transfer'),
    replace: t('인물 교체', 'Replace subject'),
    style: t('연출 참고', 'Match style'),
  })[mode]

export function FalStorageNotice() {
  return (
    <p>
      {t(
        '입력 사진과 영상, 생성 결과는 fal.ai에 저장되며 링크를 아는 누구나 볼 수 있습니다. 파일은 24시간 후 만료되도록 요청합니다. 만료 전에 생성 기록에서 ‘상태 확인’을 눌러 완성된 영상을 이 기기에 저장하세요. 상태 확인은 무료입니다.',
        'fal.ai stores the photos, clip and result. Anyone with the link can access them. We request that files expire after 24 hours. Before expiry, use Check status in History to save the finished video to this device. Status checks are free.',
      )}
    </p>
  )
}

export function EngineSetup({ engine }: { engine: ReelEngine }) {
  return (
    <div className="reel-message">
      {engine === 'fal'
        ? t(
            '생성하려면 .env에 FAL_KEY를 설정한 뒤 서버를 다시 시작하세요.',
            'To generate, set FAL_KEY in .env and restart the server.',
          )
        : t(
            '로컬 생성은 NODELOOM_COMFY_WORKFLOWS에 이 모드의 ComfyUI 워크플로를 구성하세요.',
            'Configure a ComfyUI workflow for this mode in NODELOOM_COMFY_WORKFLOWS.',
          )}
      <p>
        {t(
          '설정 전에도 요청 검토와 영상 편집은 가능합니다.',
          'You can still review the request and edit videos.',
        )}
      </p>
    </div>
  )
}

type Role = 'faceId' | 'bodyId'
const roleLabel = (role: Role) =>
  role === 'faceId' ? t('얼굴 사진', 'Face photo') : t('전신 사진', 'Full-body photo')
const roles = ['faceId', 'bodyId'] as const

export function Generate({
  draft,
  source,
  photos,
  update,
  ready,
}: {
  draft: GenerationForm
  source?: ReelMedia
  photos: PhotoSource
  update: (draft: GenerationForm) => void
  ready: boolean
}) {
  const [picker, setPicker] = useState<Role>()
  const profile = photos.profiles.find((p) => p.id === draft.profileId)
  const preserve = {
    face: t('이목구비', 'Face'),
    hair: t('헤어스타일', 'Hair'),
    skin: t('피부', 'Skin'),
    build: t('키와 비율', 'Height & build'),
    figure: t('체형', 'Figure'),
    limbs: t('팔다리', 'Limbs'),
    outfit: t('의상과 액세서리', 'Outfit & accessories'),
  }
  const guide = {
    motion: t(
      '전신 사진의 인물과 배경에 참고 영상의 동작을 적용합니다.',
      'Animate the full-body photo with the movements in the clip.',
    ),
    replace: t(
      '참고 영상의 동작과 배경을 살려 인물을 바꿉니다. 의상은 아래에서 선택하세요.',
      'Replace the subject and keep the action and setting. Choose whose outfit to keep below.',
    ),
    style: t(
      '원본의 분위기와 카메라 움직임을 참고해 새 장면을 구성합니다.',
      'Create a new scene guided by the camera motion and mood of the original.',
    ),
  }
  const maxDuration = draft.mode === 'motion' ? 30000 : 15000
  return (
    <>
      <section>
        <h3>{t('영상 생성 방식', 'Generation mode')}</h3>
        <div className="reel-switch">
          {reelModes.map((mode) => (
            <button
              key={mode}
              aria-pressed={mode === draft.mode}
              onClick={() => {
                if (mode !== draft.mode)
                  update({
                    ...draft,
                    mode,
                    preserve:
                      mode === 'replace'
                        ? draft.preserve.filter((trait) => trait !== 'outfit')
                        : draft.preserve,
                  })
              }}
            >
              {modeLabel(mode)}
            </button>
          ))}
        </div>
        <p>{guide[draft.mode]}</p>
        {source && (
          <div className="reel-row">
            <TimeInput
              label={t('시작 (초)', 'Start (s)')}
              value={draft.startMs}
              max={source.durationMs - 3000}
              change={(startMs) => update({ ...draft, startMs })}
            />
            <TimeInput
              whole
              label={t('길이 (초)', 'Duration (s)')}
              value={draft.durationMs}
              max={maxDuration}
              change={(durationMs) => update({ ...draft, durationMs })}
            />
            <small>
              {t('3초부터 ', '3 to ')}
              {maxDuration / 1000}
              {t('초까지, 1초 단위', ' s in whole seconds')}
            </small>
          </div>
        )}
      </section>
      <section>
        <div className="reel-row">
          <h3>{t('캐릭터', 'Character')}</h3>
          <select
            value={profile?.id ?? ''}
            aria-label={t('캐릭터 프로필', 'Character profile')}
            onChange={(e) => {
              const item = photos.profiles.find((p) => p.id === e.target.value)
              update(
                item
                  ? applyProfile(draft, item)
                  : { ...draft, profileId: '', faceId: '', bodyId: '', appearance: '' },
              )
              setPicker(undefined)
            }}
          >
            <option value="">{t('직접 선택', 'Choose photos')}</option>
            {photos.profiles.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
        <div className="reel-photos">
          {roles.map((role) => {
            const id = draft[role]
            const Icon = role === 'faceId' ? ScanFace : PersonStanding
            return (
              <button
                className="reel-role"
                key={role}
                aria-pressed={picker === role}
                aria-label={roleLabel(role) + t(' 선택', ' selection')}
                onClick={() => setPicker(picker === role ? undefined : role)}
              >
                {id ? <Thumb id={id} /> : <Icon />}
                <span>
                  <strong>{roleLabel(role)}</strong>
                  <small>
                    {id
                      ? (photos.assets[id]?.name ?? t('사진 변경', 'Change photo'))
                      : t('선택하기', 'Choose photo')}
                  </small>
                </span>
              </button>
            )
          })}
        </div>
        {draft.faceId && draft.faceId === draft.bodyId && (
          <p>
            {t(
              '두 기준에 같은 사진을 사용합니다. 얼굴과 전신이 모두 보이는지 확인하세요.',
              'Both roles use one photo. Make sure the face and full body are visible.',
            )}
          </p>
        )}
        {picker && (
          <div className="reel-picker">
            <div className="reel-row">
              <strong>
                {roleLabel(picker)} {t('선택', 'selection')}
              </strong>
              <button
                aria-label={t('사진 선택 닫기', 'Close photo picker')}
                onClick={() => setPicker(undefined)}
              >
                <X />
              </button>
            </div>
            <PhotoPicker
              {...photos}
              savingProfile={false}
              disableProfileApply={false}
              selected={draft[picker] ? [draft[picker]] : []}
              excluded={[]}
              limit={2}
              choose={(id) => {
                update(pickPhoto(draft, picker, id, profile))
                setPicker(undefined)
              }}
            />
          </div>
        )}
        <label className="reel-field">
          {t('캐릭터 외형', 'Character appearance')}
          <textarea
            rows={2}
            value={draft.appearance}
            maxLength={2048}
            placeholder={t('계속 유지할 특징을 적으세요.', 'Describe the features to preserve.')}
            onChange={(e) => update({ ...draft, appearance: e.target.value })}
          />
        </label>
        <div className="reel-traits" role="group" aria-label={t('보존할 특징', 'Features to preserve')}>
          {traits.map((trait) => {
            const active = draft.preserve.includes(trait)
            return (
              <button
                key={trait}
                aria-pressed={active}
                onClick={() =>
                  update({
                    ...draft,
                    preserve: active ? draft.preserve.filter((k) => k !== trait) : [...draft.preserve, trait],
                  })
                }
              >
                {active && <Check />}
                {preserve[trait]}
              </button>
            )
          })}
        </div>
        {draft.mode === 'replace' && (
          <p>
            {draft.preserve.includes('outfit')
              ? t('캐릭터 사진의 의상을 유지합니다.', 'Keep the clothing in the character photo.')
              : t('참고 영상의 의상을 유지합니다.', 'Keep the clothing in the reference video.')}
          </p>
        )}
      </section>
      <section>
        <label className="reel-field">
          {t('장면 설명', 'Scene directions')}
          <textarea
            rows={2}
            maxLength={1000}
            value={draft.prompt}
            placeholder={t(
              '의상, 배경, 동작 등 바꿀 부분을 적으세요.',
              'Describe changes to the outfit, setting or movement.',
            )}
            onChange={(e) => update({ ...draft, prompt: e.target.value })}
          />
        </label>
        <label className="reel-row">
          {t('생성 엔진', 'Video engine')}
          <select
            value={draft.engine}
            onChange={(e) => update({ ...draft, engine: e.target.value === 'local' ? 'local' : 'fal' })}
          >
            <option value="fal">Kling · fal.ai</option>
            <option value="local">ComfyUI · {t('로컬', 'Local')}</option>
          </select>
        </label>
        {!ready && <EngineSetup engine={draft.engine} />}
      </section>
    </>
  )
}

export function PlanDetails({ plan, source }: { plan: ReelPlan; source?: ReelMedia }) {
  const { draft } = plan
  return (
    <section>
      <div className="reel-row">
        <h3>{modeLabel(draft.mode)}</h3>
        <strong>
          {draft.engine === 'fal'
            ? t('예상 ', 'Est. ') + costLabel(plan.costMillis)
            : t('로컬 생성', 'Local generation')}
        </strong>
      </div>
      <p>{plan.model}</p>
      <div className="reel-photos">
        {roles.map((role) => (
          <div className="reel-role" key={role}>
            <Thumb id={draft[role]} />
            {roleLabel(role)}
          </div>
        ))}
      </div>
      <strong>
        {source?.name} · {clock(draft.startMs)} – {clock(draft.endMs)}
      </strong>
      <h4>{t('최종 지시문', 'Final instructions')}</h4>
      <div className="reel-instruction">{plan.instruction}</div>
    </section>
  )
}
