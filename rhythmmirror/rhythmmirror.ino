/* =====================================================================
 *  리듬미러 - 아두이노 코드 (센서 5개: 위/오른쪽/아래/왼쪽 + 중앙)
 * =====================================================================
 *
 *  하는 일
 *  -------
 *  피에조 센서 5개를 계속 읽다가 "쳤다"를 감지하면, 그 순간의 시각과
 *  센서별 최대값(피크)을 글자 한 줄로 화면(JS)에 보낸다.
 *
 *  연결 (센서 순서가 JS의 SENSOR_POS 와 같아야 함)
 *  -----------------------------------------------
 *    A0 = 위 / A1 = 오른쪽 / A2 = 아래 / A3 = 왼쪽 / A4 = 중앙
 *    (A4는 I2C 핀(SDA)과 같은 핀이다. 쉴드의 I2C 줄에 다른 모듈을 꽂지 말 것)
 *
 *  화면 -> 아두이노 (한 줄씩, 끝에 줄바꿈)
 *  ---------------------------------------
 *    T,n     시계 맞추기 요청     -> 즉시  P,n,아두이노시각ms  로 답장
 *    Z       기준점 다시 재기     -> OK,Z,b0,b1,b2,b3,b4
 *    S숫자   문턱값 바꾸기 (예: S20) -> OK,S,문턱값
 *    ?       상태 알려줘          -> I,문턱값,BPM,b0,b1,b2,b3,b4
 *    M숫자   BPM 값 저장 (예: M100)  -> OK,M,BPM
 *
 *  아두이노 -> 화면
 *  ----------------
 *    H,번호,타격시각ms,위,오른쪽,아래,왼쪽,중앙   타격 한 번 (값 5개)
 *    P,n,시각ms                                   시계 맞추기 답장
 *    I,... / OK,...                               상태 / 명령 처리 결과
 * ===================================================================== */

// ---------------------------------------------------------------- 설정값
// 통신 속도: HTML의 [연결 방식]과 같아야 한다. (USB = 115200, 블루투스 HC-06 = 9600)
const long BAUD = 115200;

const uint8_t NUM_SENSORS = 5;                              // 센서 개수
const uint8_t PINS[NUM_SENSORS] = {A0, A1, A2, A3, A4};     // 위, 오른쪽, 아래, 왼쪽, 중앙

// 실제로 연결한 센서만 true. (연결하지 않은 핀은 값이 떠돌아서 가짜 신호가 생기므로 false로 둔다)
const bool USED[NUM_SENSORS] = {true, true, true, true, true};

int  threshold = 70;     // 문턱값: 기준점을 뺀 값이 이보다 크면 "쳤다"고 본다 (가만히 둘 때 값 약 40~60보다 높게, 가장 약한 타격 약 90보다 낮게)
int  bpmValue  = 100;    // 화면이 M숫자로 알려 준 BPM (상태 보고용으로만 저장)

// true면: 사용하는 센서 중 "가장 작은 피크"도 문턱값 이상일 때만 타격으로 인정한다.
// false면: 하나라도 문턱값을 넘으면 타격으로 인정한다. (패드 가장자리를 칠 때 반대쪽 센서 값이 작으면 false가 낫다)
const bool REQUIRE_MIN_PEAK = true;

const unsigned long PEAK_WINDOW_US = 5000;  // 쳤다고 감지한 뒤 피크를 찾는 시간 (5ms)
const unsigned long HOLDOFF_MS     = 150;   // 한 번 친 뒤 다시 감지하지 않는 시간 (울림 때문에 두 번 잡히는 것 방지. 한 번 쳤는데 두 줄 나오면 늘리고, 빠른 연타가 사라지면 줄인다)
const int           BASE_SAMPLES   = 200;   // 기준점을 잴 때 읽는 횟수

// ---------------------------------------------------------------- 상태
int           baseline[NUM_SENSORS];        // 가만히 있을 때의 센서 값 (기준점)
unsigned int  hitCount  = 0;                // 타격 번호
bool          armed     = true;             // 다음 타격을 받을 준비가 되었는가
unsigned long lastHitMs = 0;                // 마지막 타격 시각

char          rxBuf[24];                    // 화면에서 온 글자를 한 줄 완성될 때까지 모으는 곳
uint8_t       rxLen = 0;

// ---------------------------------------------------------------- 도우미
/** 센서 k의 현재 값에서 기준점을 뺀 값 (0 미만은 0). 사용하지 않는 센서는 항상 0. */
int readCh(uint8_t k) {
  if (!USED[k]) return 0;
  int v = analogRead(PINS[k]) - baseline[k];
  return v > 0 ? v : 0;
}

/** 기준점 재기: 패드를 건드리지 않은 상태에서 평균을 낸다. */
void measureBaseline() {
  long sum[NUM_SENSORS];
  for (uint8_t k = 0; k < NUM_SENSORS; k++) sum[k] = 0;
  for (int i = 0; i < BASE_SAMPLES; i++) {
    for (uint8_t k = 0; k < NUM_SENSORS; k++) sum[k] += analogRead(PINS[k]);
    delay(1);
  }
  for (uint8_t k = 0; k < NUM_SENSORS; k++) baseline[k] = USED[k] ? (int)(sum[k] / BASE_SAMPLES) : 0;
}

/** 상태 줄 보내기: I,문턱값,BPM,기준점 5개 */
void sendInfo() {
  char buf[64];
  snprintf(buf, sizeof(buf), "I,%d,%d,%d,%d,%d,%d,%d",
           threshold, bpmValue, baseline[0], baseline[1], baseline[2], baseline[3], baseline[4]);
  Serial.println(buf);
}

// ---------------------------------------------------------------- 화면에서 온 명령 처리
/** line: 한 줄 (줄바꿈 제외),  rxMs: 그 줄이 완성된 순간의 시각 */
void handleCommand(char* line, unsigned long rxMs) {
  char buf[64];
  switch (line[0]) {

    case 'T':   // T,n  ->  P,n,시각   (시계 맞추기. 가능한 한 빨리 답해야 오차가 작다)
      if (line[1] == ',') {
        snprintf(buf, sizeof(buf), "P,%s,%lu", line + 2, rxMs);
        Serial.println(buf);
      }
      break;

    case 'Z':   // 기준점 다시 재기
      measureBaseline();
      snprintf(buf, sizeof(buf), "OK,Z,%d,%d,%d,%d,%d",
               baseline[0], baseline[1], baseline[2], baseline[3], baseline[4]);
      Serial.println(buf);
      armed = true;
      break;

    case 'S': { // S숫자  문턱값 바꾸기
      long v = atol(line + 1);
      if (v >= 1 && v <= 1023) threshold = (int)v;
      snprintf(buf, sizeof(buf), "OK,S,%d", threshold);
      Serial.println(buf);
      break;
    }

    case 'M': { // M숫자  BPM 저장
      long v = atol(line + 1);
      if (v >= 40 && v <= 200) bpmValue = (int)v;
      snprintf(buf, sizeof(buf), "OK,M,%d", bpmValue);
      Serial.println(buf);
      break;
    }

    case '?':   // 상태 알려줘
      sendInfo();
      break;

    default:    // 모르는 명령
      snprintf(buf, sizeof(buf), "E,unknown,%s", line);
      Serial.println(buf);
      break;
  }
}

/** 화면에서 온 글자를 읽어 한 줄이 완성되면 handleCommand()로 넘긴다. */
void handleSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      unsigned long rxMs = millis();     // 줄이 완성된 순간의 시각 (시계 맞추기용)
      rxBuf[rxLen] = 0;
      if (rxLen > 0) handleCommand(rxBuf, rxMs);
      rxLen = 0;
    } else if (c != '\r') {
      if (rxLen < sizeof(rxBuf) - 1) rxBuf[rxLen++] = c;   // 너무 길면 넘치는 글자는 버린다
    }
  }
}

// ---------------------------------------------------------------- 시작
void setup() {
  Serial.begin(BAUD);
  measureBaseline();     // 켜지는 동안 패드를 건드리지 마세요
  sendInfo();            // 연결되면 화면에 상태가 바로 보이게
}

// ---------------------------------------------------------------- 반복
void loop() {
  handleSerial();        // 화면에서 온 명령 먼저 처리

  // 한 번 친 뒤에는: 쉬는 시간이 지나고 + 센서가 조용해질 때까지 기다렸다가 다시 준비
  if (!armed) {
    if (millis() - lastHitMs >= HOLDOFF_MS) {
      bool quiet = true;
      for (uint8_t k = 0; k < NUM_SENSORS; k++) if (readCh(k) >= threshold) quiet = false;
      if (quiet) armed = true;
    }
    return;
  }

  // 센서 5개를 읽어서 하나라도 문턱값을 넘는지 본다
  int v[NUM_SENSORS];
  int maxv = 0;
  for (uint8_t k = 0; k < NUM_SENSORS; k++) {
    v[k] = readCh(k);
    if (v[k] > maxv) maxv = v[k];
  }
  if (maxv < threshold) return;

  // ----- 타격 감지! -----
  unsigned long tHit = millis();      // 친 시각 (화면의 시계 맞추기가 이 값을 화면 시각으로 바꿔 준다)
  int peak[NUM_SENSORS];
  for (uint8_t k = 0; k < NUM_SENSORS; k++) peak[k] = v[k];

  // 짧은 시간 동안 계속 읽으면서 센서별 최대값(피크)을 찾는다
  unsigned long t0 = micros();
  while (micros() - t0 < PEAK_WINDOW_US) {
    for (uint8_t k = 0; k < NUM_SENSORS; k++) {
      int x = readCh(k);
      if (x > peak[k]) peak[k] = x;
    }
  }

  // 사용하는 센서 중 가장 작은 피크가 문턱값 미만이면 타격으로 보지 않고 버린다 (아무것도 보내지 않음)
  if (REQUIRE_MIN_PEAK) {
    int minPeak = 32767;
    for (uint8_t k = 0; k < NUM_SENSORS; k++) {
      if (USED[k] && peak[k] < minPeak) minPeak = peak[k];
    }
    if (minPeak < threshold) {
      armed = false;                 // 쉬는 시간을 거친 뒤 다시 준비
      lastHitMs = millis();
      return;
    }
  }

  // H,번호,시각,위,오른쪽,아래,왼쪽,중앙
  hitCount++;
  char buf[64];
  snprintf(buf, sizeof(buf), "H,%u,%lu,%d,%d,%d,%d,%d",
           hitCount, tHit, peak[0], peak[1], peak[2], peak[3], peak[4]);
  Serial.println(buf);

  armed = false;
  lastHitMs = millis();
}
