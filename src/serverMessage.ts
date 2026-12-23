import { language } from '../shared/i18n'

// Server errors can also come from requests saved by older versions.
const translations: Record<string, string> = {
  '파일 한 개를 200MB 이내로 올리세요.': 'Upload one file up to 200 MB.',
  '미디어 파일을 선택하세요.': 'Choose a media file.',
  '선택한 영상 엔진의 설정과 모드 지원 여부를 확인하세요.':
    'Check the video engine configuration and supported modes.',
  '다른 영상 처리 중입니다. 잠시 후 다시 시도하세요.': 'Another video is being processed. Try again later.',
  '검토한 요청이 만료되었습니다. 다시 검토하세요.': 'This request expired. Review it again.',
  '참고 영상을 준비하지 못했습니다.': 'Could not prepare the reference video.',
  '생성 자료를 준비하지 못했습니다. 파일과 엔진 설정을 확인하세요.':
    'Could not prepare generation inputs. Check your files and engine settings.',
  '영상 보관 기한이 만료되었습니다. 제공자의 작업 내역을 확인하세요.':
    'The video expired. Check your provider’s request history.',
  '영상 엔진이 생성을 완료하지 못했습니다.': 'The video engine could not finish generation.',
  '결과를 가져오지 못했습니다. 다시 생성하지 말고 상태를 확인하세요.':
    'Could not retrieve the video. Check the status again to avoid a second charge.',
  '영상 길이와 선택 구간을 확인하세요.': 'Check the video duration and selected range.',
  '생성 지시가 2,500자를 넘습니다. 외형이나 장면 설명을 줄이세요.':
    'The instructions exceed 2,500 characters. Shorten the character or scene description.',
  '전체 편집 길이는 90초까지입니다.': 'The edit can be up to 90 seconds long.',
  '음악 파일을 선택하세요.': 'Choose an audio file.',
  '영상 범위 내에서 자막을 겹치지 않게 시간순으로 지정하세요.':
    'Place captions in time order within the video, without overlaps.',
  '자막을 표시할 수 없습니다. 입력한 글자와 시스템 글꼴을 확인하세요.':
    'Could not render the captions. Check the text and installed fonts.',
  '생성 접수를 확인하지 못했습니다. 다시 생성하기 전에 제공자의 작업 내역과 과금을 확인하세요.':
    'Could not confirm submission. Check the provider’s jobs and charges before generating again.',
  '영상을 찾지 못했습니다.': 'Video not found.',
  '로컬 미디어 파일을 찾지 못했습니다.': 'Local media file not found.',
  'FFmpeg와 FFprobe 설치를 확인하세요.': 'Check your FFmpeg and FFprobe installation.',
  '미디어 처리 시간이 초과되었습니다. 짧은 파일을 사용하세요.':
    'Media processing timed out. Try a shorter file.',
  '파일을 처리할 수 없습니다. 미디어 형식과 재생 상태를 확인하세요.':
    'Could not process the file. Check the format and playback.',
  '영상과 음악은 파일당 최대 200MB까지 지원합니다.': 'Each video or audio file can be up to 200 MB.',
  '비어 있지 않은 미디어 파일을 선택하세요.': 'Choose a non-empty media file.',
  'MP4 또는 MOV 영상을 선택하세요.': 'Choose an MP4 or MOV video.',
  '0.5초에서 180초 사이의 파일을 선택하세요.': 'Choose a file lasting 0.5 to 180 seconds.',
  '영상 해상도나 가로세로 비율을 확인하세요.': 'Check the video resolution and aspect ratio.',
  '미디어 길이가 일치하지 않습니다. 원본 파일을 확인하세요.':
    'The duration changed during conversion. Check the original file.',
  '참고 영상은 각 변이 720~3840픽셀이어야 합니다.':
    'The reference width and height must each be between 720 and 3,840 pixels.',
  '완성 영상의 크기와 오디오를 확인할 수 없습니다.': 'Could not verify the exported dimensions or audio.',
  '서로 다른 사진을 선택하세요.': 'Choose different photos for each input.',
  '특징 추출에는 사진을 최대 15장까지 사용할 수 있습니다.': 'Use up to 15 photos for trait extraction.',
  '작업 상태가 변경되었습니다. 다시 확인하세요.': 'The run changed. Review it again.',
  '작업을 찾을 수 없습니다.': 'Run not found.',
  '이미 전송했을 수 있습니다. 구독 사용량을 확인하세요.':
    'The request may have been sent. Check your subscription usage.',
  '다른 창에서 변경했습니다. 저장 전에 다시 열어 주세요.': 'Another tab saved changes. Reopen before saving.',
  '작업 기록을 다시 열어 주세요.': 'Reopen the run history.',
  'Docker의 ChatGPT 연결 서비스를 확인하고 모델을 새로고침하세요.':
    'Check the ChatGPT service in Docker and refresh the models.',
  '다른 ChatGPT 작업이 진행 중입니다.': 'Another ChatGPT task is running.',
  'ChatGPT로 보낼 요청을 확인하세요.': 'Check the request before sending it to ChatGPT.',
  'Mac에서 Codex 로그인 상태와 모델 설정을 확인하세요.':
    'Check your Codex login and model settings on the Mac.',
  'Codex 응답을 확인할 수 없습니다. CLI 버전과 로그인 상태를 확인하세요.':
    'Could not read the Codex response. Check the CLI version and login.',
  '선택한 모델과 추론 수준을 사용할 수 없습니다. 모델 목록을 새로고침하세요.':
    'This model and reasoning effort are unavailable. Refresh the models.',
  '이미지 입력을 지원하는 모델을 선택하세요.': 'Choose a model that supports image input.',
  '작업이 취소되었습니다.': 'Task canceled.',
  'Codex 외부 도구를 비활성화할 수 없어 작업을 중단했습니다. CLI와 MCP 설정을 확인하세요.':
    'Could not disable external tools. Check the Codex CLI and MCP settings.',
  'Codex에서 허용되지 않은 도구를 요청해 작업을 중단했습니다.':
    'Codex requested an unauthorized tool. The task has stopped.',
  '이 ChatGPT 계정에 사용 가능한 GPT 모델이 없습니다.':
    'No GPT models are available for this ChatGPT account.',
  'Codex 작업을 시작하지 못했습니다.': 'Could not start the Codex task.',
  'Codex 작업이 완료되지 않았습니다.': 'The Codex task did not finish.',
  'Codex 작업에 실패했습니다. 로그인과 사용 한도를 확인하세요.':
    'Codex failed. Check your login and usage limits.',
  '이미지 생성에 실패했습니다. ChatGPT 사용 한도를 확인하세요.':
    'Image generation failed. Check your ChatGPT usage limits.',
  'Codex에서 최종 답변을 받지 못했습니다.': 'Codex did not return a final answer.',
  '요청한 수량의 이미지를 받지 못했습니다.': 'The number of images received did not match the request.',
  '중복된 이미지를 받았습니다.': 'Codex returned duplicate images.',
  'Codex CLI에서 ChatGPT 계정으로 로그인하세요.': 'Sign in to the Codex CLI with your ChatGPT account.',
  '참조 이미지 형식을 확인하세요.': 'Check the reference image format.',
  'Codex 응답 시간이 초과되었습니다.': 'Codex timed out.',
  'Codex CLI가 종료되었습니다. 설치 상태를 확인하세요.': 'The Codex CLI exited. Check your installation.',
  'Mac에서 codex login 후 npm run chatgpt를 실행하고 모델을 새로고침하세요.':
    'The ChatGPT helper is offline. Start it on your Mac and refresh the models.',
  'ChatGPT 작업을 중단했습니다.': 'ChatGPT task stopped.',
  'ChatGPT 응답 시간이 초과됐습니다. 구독 사용량을 확인하세요.':
    'ChatGPT timed out. Check your subscription usage.',
  'ChatGPT 응답을 확인할 수 없습니다.': 'Could not read the ChatGPT response.',
  '확대할 이미지를 한 장만 선택하세요.': 'Select one image to upscale.',
  '분석할 이미지를 연결하세요.': 'Connect an image to analyze.',
  '인물과 제품에 서로 다른 원본 사진을 사용하세요.': 'Use different photos for the person and product.',
  '검수 노드에 인물과 제품 역할의 원본 사진을 연결하세요.':
    'Connect the original person and product photos to the review node and check their roles.',
  'AI Assistant에는 텍스트만 연결하세요.': 'AI Assistant only accepts text.',
  '프롬프트를 입력하세요.': 'Enter a prompt.',
  'ChatGPT 설정에서 GPT와 추론 강도를 확인하세요.':
    'Check your model and reasoning effort in ChatGPT settings.',
  'ChatGPT 구독 연결이 필요합니다. 설정을 새로고침하세요.':
    'Connect your ChatGPT subscription and refresh the models.',
  '지원하지 않는 모델입니다.': 'This model is unavailable.',
  'OpenAI API 키 인증에 실패했습니다. 키를 확인하세요.':
    'OpenAI could not verify your API key. Check the key.',
  'OpenAI 조직 인증 및 모델 접근 권한을 확인하세요.':
    'Check your OpenAI organization verification and model permissions.',
  'OpenAI 크레딧이 부족하거나 결제 한도에 도달했습니다.':
    'Check your OpenAI credit balance and spending limit.',
  'OpenAI 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.':
    'OpenAI request limit reached. Try again later.',
  'OpenAI에서 요청을 거절했습니다. 입력과 설정을 확인하세요.':
    'OpenAI declined the request. Check your input and settings.',
  'OpenAI 응답을 확인할 수 없습니다. 과금 여부를 확인한 뒤 다시 시도하세요.':
    'Could not verify the response. Check your API usage before retrying.',
  '로컬 작업에 실패했습니다. 파일과 저장 공간을 확인하세요.':
    'Local processing failed. Check your files and available disk space.',
  '로컬 확대는 4,194,304픽셀 이하 이미지를 지원합니다.':
    'Local upscaling supports images up to 4,194,304 pixels.',
  'Mac에서 이미지 확대에 실패했습니다. 원본은 그대로 보존됩니다.':
    'Upscaling failed. Your original image is safe.',
  '참조 이미지의 합계가 36MB를 넘습니다. 파일 크기를 줄이세요.':
    'The references exceed 36 MB in total. Reduce their size.',
  '추론 강도를 확인하세요.': 'Check the reasoning effort.',
  'ChatGPT에서 요청한 결과를 모두 받지 못했습니다.': 'ChatGPT did not return all requested results.',
  '서버의 .env 파일에 OPENAI_API_KEY를 설정하고 다시 시작하세요.':
    'Set OPENAI_API_KEY in the server’s .env file and restart the server.',
  '생성 경로와 요청한 작업이 일치하지 않습니다.': 'The saved workflow does not match the request.',
  '생성 경로에 선택한 입력 이미지가 없습니다.':
    'The selected input image is missing from the saved workflow.',
  '이미 사용한 작업 ID입니다.': 'This task ID is already in use.',
  '분기한 버전을 확인하세요.': 'Check the source version for this branch.',
  '이미 사용한 버전 ID입니다.': 'This version ID is already in use.',
  '분기한 버전을 찾지 못했습니다.': 'Could not find the source version.',
  '저장된 생성 경로가 없습니다.': 'No workflow was saved for this image.',
  '저장된 버전을 찾지 못했습니다.': 'Saved version not found.',
  '이미지를 찾지 못했습니다.': 'Image not found.',
  '캔버스 파일이 손상되었거나 지원하지 않는 형식입니다.': 'The canvas file is damaged or unsupported.',
  '파일 열기 요청이 만료되었습니다. 파일을 다시 선택하세요.': 'The import expired. Choose the file again.',
  '캔버스 파일의 용량 또는 이미지 수가 한도를 초과했습니다.':
    'The canvas file exceeds the size or image count limit.',
  '캔버스에서 사용하는 이미지 원본을 확인할 수 없습니다.':
    'Could not verify the original images used by this canvas.',
  '기존 이미지와 파일의 이미지가 일치하지 않습니다.':
    'An image in the file conflicts with an existing image in your library.',
  '올바른 PNG, JPEG 또는 WebP 이미지가 필요합니다. 최대 32 메가픽셀까지 지원합니다.':
    'Use a valid PNG, JPEG or WebP image up to 32 megapixels.',
  '로컬 주소로 접속하세요.': 'Open Nodeloom at its local address.',
  '다른 사이트에서 보낸 요청은 허용되지 않습니다.': 'Requests from other sites are blocked.',
  '다른 창에서 작업공간을 만들었습니다. 다시 열어 주세요.':
    'Another tab created the workspace. Reload the page.',
  '이미지 파일을 선택하세요.': 'Choose an image file.',
  '이미 요청한 작업입니다. 처리 또는 과금 여부를 확인하세요.':
    'This request was already sent. Check its status and usage before retrying.',
  '다른 작업이 진행 중입니다. 완료 후 실행하세요.': 'Another task is running. Wait for it to finish.',
  '응답에 결과가 없습니다. 요청 내역을 확인하세요.': 'No result was returned. Check your request history.',
  '요청한 경로를 찾지 못했습니다.': 'Path not found.',
  '입력값과 작업 설정을 확인하세요.': 'Check your input and task settings.',
  '파일 한 장당 최대 32MB까지 올릴 수 있습니다.': 'The maximum file size is 32 MB per image.',
  '작업 데이터는 16MB까지 보낼 수 있습니다. 캔버스 크기를 줄이세요.':
    'The request exceeds 16 MB. Reduce the size of your canvas.',
  '실행 계획은 32MB까지 보낼 수 있습니다. 캔버스 크기를 줄이세요.':
    'The run plan exceeds 32 MB. Reduce the size of your canvas.',
}

export function serverMessage(message: string) {
  return language() === 'en' && Object.hasOwn(translations, message) ? translations[message] : message
}
