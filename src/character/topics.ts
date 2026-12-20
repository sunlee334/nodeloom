import { t } from '../../shared/i18n'

export function guideTopics() {
  return [
    {
      id: '01',
      title: t('얼굴 기준', 'Face references'),
      ids: ['F00', 'N00', 'S00', 'A00', 'A01', 'A03'],
      hint: t(
        '정면에서 눈 간격과 턱선을 맞추고, 점과 주근깨는 원본에서 보이는 위치만 확인하세요.',
        'Match eye spacing and jawline from the front. Check only marks and freckles visible in the reference.',
      ),
    },
    {
      id: '02',
      title: t('체형 기준', 'Body references'),
      ids: ['J01', 'J02', 'J03', 'J04', 'J00', 'J01C'],
      hint: t(
        '맨발로 선 정면을 기준으로 어깨와 골반 폭을 비교하세요. 정해 둔 치수만 고정 프롬프트에 적으세요.',
        'Compare shoulder and hip width against a barefoot front view. Enter only known measurements in the fixed prompt.',
      ),
    },
    {
      id: '03',
      title: t('얼굴 회전', 'Head turns'),
      ids: ['L45', 'L90', 'L20', 'R20', 'R45', 'R90'],
      hint: t(
        '고개를 돌릴수록 먼 쪽 눈과 볼이 얼마나 가려지는지 양쪽 사선에서 비교하세요.',
        'Compare both turns to see how much of the far eye and cheek disappears as the head turns.',
      ),
    },
    {
      id: '04',
      title: t('고개와 카메라', 'Head and camera angles'),
      ids: ['UP', 'DN', 'M10', 'G03', 'G04', 'G06'],
      hint: t(
        '턱을 내릴 때와 카메라를 올릴 때 눈꺼풀과 턱 밑이 어떻게 달라지는지 비교하세요.',
        'Compare the eyelids and the underside of the chin when lowering the head versus raising the camera.',
      ),
    },
    {
      id: '05',
      title: t('시선과 눈꺼풀', 'Gaze and eyelids'),
      ids: ['GL', 'GR', 'C01', 'F05', 'F09', 'C02'],
      hint: t(
        '두 눈이 같은 지점을 보는지, 눈동자를 따라 눈꺼풀이 움직이는지 확인하세요.',
        'Check that both eyes focus on the same point and that the lids follow the gaze.',
      ),
    },
    {
      id: '06',
      title: t('표정 변화', 'Changing expressions'),
      ids: ['CS', 'CL', 'OH', 'F01', 'F02', 'F10'],
      hint: t(
        '미소가 번질 때 입꼬리와 볼이 함께 올라가고 눈가가 좁아지는지 살펴보세요.',
        'As the smile grows, check that the cheeks rise with the corners of the mouth and the eyes narrow.',
      ),
    },
    {
      id: '07',
      title: t('미소와 입술', 'Smile and lips'),
      ids: ['SM', 'M02', 'C07', 'C08', 'C10', 'C15'],
      hint: t(
        '가벼운 미소와 큰 웃음에서 윗입술의 굴곡과 앞니가 보이는 범위를 대조하세요.',
        'Compare the upper lip curve and how much of the front teeth shows in a small smile and a broad grin.',
      ),
    },
    {
      id: '08',
      title: t('대화와 호흡', 'Speech and breathing'),
      ids: ['TK', 'S02', 'F04', 'F07', 'F08', 'F06'],
      hint: t(
        '발음에 따라 아래턱이 움직이는지, 숨을 들이쉴 때 입술이 얼마나 벌어지는지 보세요.',
        'Watch the lower jaw move with speech and check how far the lips part on an inhale.',
      ),
    },
    {
      id: '09',
      title: t('연령과 일상 표정', 'Age and everyday expressions'),
      ids: ['M12', 'A02', 'A05', 'H01', 'F11', 'F14'],
      hint: t(
        '피곤하거나 화장한 얼굴에서도 눈 밑과 입가의 결이 같은 연령대로 보이는지 비교하세요.',
        'Compare texture under the eyes and around the mouth to check apparent age with fatigue or makeup.',
      ),
    },
    {
      id: '10',
      title: t('정면 비율과 입체감', 'Front proportions and depth'),
      ids: ['V03', 'B01', 'B02', 'B04', 'B05', 'A04'],
      hint: t(
        '정면에서 광대와 턱의 폭을 비교한 뒤 사선에서 앞볼에 생기는 그림자를 보세요.',
        'Compare cheekbone and jaw widths from the front, then check the cheek shadows at an angle.',
      ),
    },
    {
      id: '11',
      title: t('옆선과 턱끝', 'Profile and chin'),
      ids: ['V04', 'M05', 'B08', 'B03', 'B06', 'G01'],
      hint: t(
        '양쪽 옆얼굴에서 코끝과 입술, 턱끝이 얼마나 앞으로 나오는지 대조하세요.',
        'Compare how far the nose tip, lips and chin project in the two profiles.',
      ),
    },
    {
      id: '12',
      title: t('미간과 코', 'Brows and nose'),
      ids: ['M11', 'M01', 'C14', 'C09', 'C03', 'C06'],
      hint: t(
        '눈썹 안쪽의 간격과 콧등이 시작되는 위치를 표정이 바뀌기 전후로 비교하세요.',
        'Compare the brow gap and the start of the nose bridge before and after the expression changes.',
      ),
    },
    {
      id: '13',
      title: t('홍채와 속눈썹', 'Irises and eyelashes'),
      ids: ['M18', 'M03', 'M04', 'C11', 'C12', 'C13'],
      hint: t(
        '빛이 바뀔 때 홍채의 반사광과 속눈썹 그림자가 같은 광원을 따르는지 확인하세요.',
        'As the light changes, check that the catchlights and eyelash shadows follow the same light source.',
      ),
    },
    {
      id: '14',
      title: t('피부 결·혈색', 'Skin texture and color'),
      ids: ['M06', 'D01', 'D02', 'D03', 'D05', 'D06'],
      hint: t(
        '같은 볼을 확대한 뒤 앞빛과 옆빛에서 솜털, 모공과 혈색이 어떻게 보이는지 비교하세요.',
        'Compare fine hairs, pores and skin color on the same cheek in front and side light.',
      ),
    },
    {
      id: '15',
      title: t('헤어라인과 머리 모양', 'Hairline and hairstyle'),
      ids: ['H00', 'E00', 'E01', 'E02', 'E05', 'M08'],
      hint: t(
        '머리를 넘기기 전후에 가르마와 관자놀이의 잔머리 위치를 확인하세요.',
        'Check the part and fine hairs at the temples before and after brushing the hair back.',
      ),
    },
    {
      id: '16',
      title: t('양쪽 귀', 'Both ears'),
      ids: ['E45', 'E20', 'E90', 'C04', 'C05', 'C16'],
      hint: t(
        '인물 본인의 좌우를 구분해 귓바퀴가 접히는 모양과 귓불 높이를 비교하세요.',
        'Compare the folds of the rim and the lobe height on each ear, using the subject’s own left and right.',
      ),
    },
    {
      id: '17',
      title: t('조명과 색', 'Lighting and color'),
      ids: ['WL', 'V01', 'V02', 'BL', 'G02', 'D04'],
      hint: t(
        '광원을 옮겼을 때 볼과 목의 그림자가 함께 바뀌고 눈과 모발의 기본색이 유지되는지 보세요.',
        'Move the light and compare cheek and neck shadows. Check that the underlying eye and hair colors stay consistent.',
      ),
    },
    {
      id: '18',
      title: t('전신 방향', 'Full-body angles'),
      ids: ['K01', 'K02', 'K03', 'J02C', 'J03C', 'J04C'],
      hint: t(
        '정수리와 바닥선을 맞춘 뒤 사선과 뒷모습에서 허리와 무릎 높이를 대조하세요.',
        'Align the crown and floor, then compare waist and knee heights in angled and rear views.',
      ),
    },
    {
      id: '19',
      title: t('목선과 어깨', 'Neck and shoulders'),
      ids: ['B00', 'BL45', 'BR45', 'E03', 'J05', 'J05C'],
      hint: t(
        '상체를 돌릴 때 목과 어깨가 만나는 지점, 쇄골의 기울기와 흉곽 깊이를 확인하세요.',
        'As the torso turns, check where the neck meets the shoulders, the collarbone slope and the depth of the rib cage.',
      ),
    },
    {
      id: '20',
      title: t('팔과 손', 'Arms and hands'),
      ids: ['K04', 'K10', 'J06', 'J08', 'J09', 'J09C'],
      hint: t(
        '팔을 들거나 펼쳤을 때 어깨부터 팔꿈치, 손끝까지 길이와 관절 위치를 비교하세요.',
        'Compare arm length and joint positions from shoulders to fingertips with the arms overhead and out to the sides.',
      ),
    },
    {
      id: '21',
      title: t('앉은 자세와 골반', 'Sitting and pelvic alignment'),
      ids: ['K05', 'K06', 'K09', 'J07', 'J07C', 'J10C'],
      hint: t(
        '앉을 때 골반의 기울기와 허벅지가 의자에 닿는 면을 정면과 옆면에서 대조하세요.',
        'Compare pelvic tilt and thigh contact with the seat in front and side views.',
      ),
    },
    {
      id: '22',
      title: t('보행과 발', 'Gait and feet'),
      ids: ['K07', 'K08', 'J10', 'J11', 'J12', 'J12C'],
      hint: t(
        '걸을 때 발이 바닥에 닿는 순서와 달릴 때 앞다리와 반대쪽 팔의 움직임을 확인하세요.',
        'Check how the foot meets the ground when walking and how the opposite arm swings with the leading leg when jogging.',
      ),
    },
    {
      id: '23',
      title: t('운동과 체온', 'Exercise and temperature'),
      ids: ['S01', 'M09', 'M13', 'G08', 'D07', 'F13'],
      hint: t(
        '운동 직후와 숨을 고른 뒤 볼과 귀, 목의 혈색이 함께 변하는지 대조하세요.',
        'Compare color in the cheeks, ears and neck immediately after exercise and again as breathing slows.',
      ),
    },
    {
      id: '24',
      title: t('역광과 날씨', 'Backlight and weather'),
      ids: ['M07', 'D08', 'G09', 'G07', 'M17', 'G12'],
      hint: t(
        '역광이 귓바퀴와 머리카락 가장자리에 닿는 모습과 바람에 움직이는 머리끝을 확인하세요.',
        'Check the backlit rims of the ears and hair, then see how the hair tips move in the wind.',
      ),
    },
    {
      id: '25',
      title: t('일상과 카메라', 'Everyday scenes and camera distance'),
      ids: ['M16', 'M15', 'M14', 'H03', 'F12', 'G11'],
      hint: t(
        '가까운 셀카에서 코와 볼의 원근을 보고, 손에 기댄 볼은 닿는 부분만 눌리는지 확인하세요.',
        'Check perspective on the nose and cheeks in a close selfie. When leaning on a hand, only the contact area should compress.',
      ),
    },
  ]
}
