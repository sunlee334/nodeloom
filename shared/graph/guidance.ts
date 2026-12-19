export const faceRole = /^\s*(인물|얼굴|person|face)\s*$/i

export function facePriority(positions: ReadonlySet<number>) {
  return (
    `얼굴 일관성을 최우선으로 한다. 얼굴 기준은 이미지 ${[...positions].join(', ')}이다. ` +
    '각 인물의 눈매와 눈 사이 거리, 코와 입술의 형태, 얼굴 비율과 턱선, 점의 위치를 유지한다. ' +
    '포즈, 의상, 배경이나 화풍 참조 속 다른 사람의 이목구비를 섞지 않는다. 여러 인물이 있으면 각자의 특징을 구분한다.'
  )
}

export const naturalPhoto =
  '사진에서는 현장광의 방향과 실제 노출, 자연스러운 색과 미세한 질감을 살린다. 피부 결, 잔머리, 미세한 비대칭을 보존한다. 뷰티 필터, 과도한 미백·광택·선명화, HDR과 인위적인 배경 흐림을 피한다. 요청한 비사진 표현은 그대로 따른다.'
