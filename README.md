# Hector-Harness

Claude Code, Codex, `.agents` 호환 도구가 스킬·훅·전역 규칙을 이 레포 하나에서 같이 쓴다.

필요: `git`, `node`. Windows / macOS / Linux.

## 설치

```sh
git clone https://github.com/JamtolSin/Hector-Harness
node Hector-Harness/harness.mjs
```

어디에 클론해도 된다. 이후 이 레포에서 `git pull` 하면 다시 맞춰진다.

## 근본 원인 커밋 검사

원인 증거 없이 증상만 고치는 커밋을 막으며, 이 머신의 모든 Git 저장소에 적용된다. 검사는 `~/.hector`에 복사한 파일로 돌므로, 이 레포를 옮기거나 다른 브랜치로 바꿔도 커밋이 막히지 않는다. `node harness.mjs`를 실행하면 복사본이 갱신된다. 이 검사만 끄려면 다음을 실행한다.

```sh
git config --global --remove-section hook.hector-root-cause
```

## 삭제

```sh
node Hector-Harness/harness.mjs uninstall
```

링크와 하네스 훅만 지운다. 그다음 레포 폴더를 지우면 된다.

## 쓰는 법

설치하면 `harness` 스킬이 들어간다. "이 스킬 추가해줘", "회고하자"처럼 말로 시키면 된다.

- 스킬 목록: [SKILL_LIST.md](SKILL_LIST.md)
- 전역 규칙: [AGENTS.md](AGENTS.md)

프로젝트 규칙을 만들 때:

```sh
node harness.mjs init <project>
```

일부 프로젝트에서만 쓰는 스킬(Obsidian 등)은 `lab/`에 있고, 그 프로젝트에 이렇게 링크한다.

```sh
node harness.mjs try <name> <project>
```

## 더 보기

- 스킬 추가·시험·삭제 명령: [SKILL_LIST.md](SKILL_LIST.md)
- 이 레포 검사: `node --test`
