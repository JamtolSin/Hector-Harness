// Three synthetic screens and the prompts. The task text and data are identical
// for both formats; only the output-format block differs (openui-lang prompt vs
// the JSON schema of the same components).
import { library, schema } from "./library.mjs";

export const screens = [
  {
    id: "form",
    title: "문의 폼",
    data: {
      title: "문의 접수",
      intro: "아래 항목을 채워 문의를 보내 주세요.",
      fields: [
        { name: "name", label: "이름", required: true },
        { name: "email", label: "이메일", required: true },
        { name: "message", label: "문의 내용", required: true },
        { name: "phone", label: "연락처", required: false },
      ],
      submitLabel: "문의 보내기",
      successText: "문의가 접수되었습니다.",
    },
  },
  {
    id: "table",
    title: "결과 표",
    data: {
      caption: "주문 처리 결과",
      columns: [
        { key: "customer", label: "고객" },
        { key: "amount", label: "금액" },
        { key: "state", label: "상태" },
      ],
      rows: [
        { id: "ORD-1001", cells: ["김민수", "120,000원", "완료"] },
        { id: "ORD-1002", cells: ["이서연", "88,000원", "대기"] },
        { id: "ORD-1003", cells: ["박준호", "45,500원", "취소"] },
      ],
    },
  },
  {
    id: "status",
    title: "상태 카드",
    data: {
      title: "배포 상태",
      status: "배포 실패 — 롤백 완료",
      retryLabel: "다시 시도",
    },
  },
];

const openuiBlock = `## 출력 형식

${library.prompt()}

Output only openui-lang. No prose, no markdown fence.`;

const jsonBlock = `## 출력 형식

Output one JSON object and nothing else: no prose, no markdown fence.
Every node is {"type": "<Component>", "props": {...}}; the root node is
{"type": "Root", "props": {"children": [...]}}. Nest sub-components the same way.
Props follow this JSON Schema of the same components:

${JSON.stringify(schema, null, 2)}`;

export function buildPrompt(screen, format) {
  return `# 화면 생성 요청

한국어 관리자 콘솔의 화면 하나를 만든다.

화면: ${screen.id} — ${screen.title}

## 데이터

${JSON.stringify(screen.data, null, 2)}

## 요구사항

- 데이터에 있는 라벨과 값을 그대로 쓴다.
- 정의된 컴포넌트만 쓰고, 화면은 하나만 만든다.
- 데이터에 없는 항목을 지어내지 않는다.

${format === "openui" ? openuiBlock : jsonBlock}
`;
}

export const formats = ["openui", "json"];

// 30 attempts: 5 per format per screen, format order alternating every repetition.
export function planAttempts(reps = 5) {
  const plan = [];
  for (const [index, screen] of screens.entries())
    for (let rep = 1; rep <= reps; rep++) {
      const order = (rep + index) % 2 === 1 ? formats : [...formats].reverse();
      for (const format of order) plan.push({ screen, format, rep });
    }
  return plan;
}
