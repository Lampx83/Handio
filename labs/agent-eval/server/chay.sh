#!/usr/bin/env bash
# Chạy bộ eval trên máy chủ có Docker, mỗi bài một container không có Internet. Chạy từ gốc kho:
#   MO_HINH=http://máy:8000 TEP_KHOA=/đường/dẫn/khoá MANG=mạng_của_mô_hình labs/agent-eval/server/chay.sh <tên-lượt> <thư-mục-ra> [k] [song-song] [bài,bài…]
set -euo pipefail
TEN=${1:?tên lượt}; RA=$(mkdir -p "${2:?thư mục ra}" && cd "$2" && pwd); K=${3:-3}; SS=${4:-3}; ONLY=${5:-}
: "${MO_HINH:?}" "${TEP_KHOA:?}" "${MANG:?}"
ANH=handio-eval:$TEN; NET=handio-eval-$TEN; CAU=handio-eval-cau-$TEN
docker build -q -f labs/agent-eval/server/Dockerfile -t "$ANH" . >/dev/null
don() { docker rm -f "$CAU" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap don EXIT; don
docker network create --internal "$NET" >/dev/null
docker run -d --name "$CAU" --user root --network "$MANG" -v "$TEP_KHOA":/khoa:ro -v "$PWD/labs/agent-eval/server/proxy.mjs":/proxy.mjs:ro \
  -e MO_HINH="$MO_HINH" -e TEP_KHOA=/khoa --entrypoint node "$ANH" /proxy.mjs >/dev/null
docker network connect --alias mo-hinh "$NET" "$CAU"
# HOI_THOAI=1: chạy bộ hội thoại (chats.ts) thay cho các bài, một container, lần lượt từng câu
if [ -n "${HOI_THOAI:-}" ]; then
  chmod 777 "$RA"
  docker run --rm --init --name "handio-eval-$TEN-chat" --network "$NET" --cpus 4 --memory 4g --shm-size 512m --cap-drop ALL --security-opt no-new-privileges \
    -v "$RA":/ra -e HANDIO_BENCH_BASE_URL=http://mo-hinh:8000/v1 -e HANDIO_BENCH_KEY=khong-can -e HANDIO_BENCH_KEY_HEADER=x-khong-dung \
    -e HANDIO_EVAL_SHA="${HANDIO_EVAL_SHA:-}" -e HANDIO_EVAL_SETTINGS="${HANDIO_EVAL_SETTINGS:-}" "$ANH" --chat ${ONLY:+--only "$ONLY"} --out /ra
  exit
fi
mot_bai() {
  local id=$1; mkdir -p "$RA/$id"; chmod 777 "$RA/$id"
  docker run --rm --init --name "handio-eval-$TEN-$id" --network "$NET" --cpus 4 --memory 4g --shm-size 512m --cap-drop ALL --security-opt no-new-privileges \
    -v "$RA/$id":/ra -e HANDIO_BENCH_BASE_URL=http://mo-hinh:8000/v1 -e HANDIO_BENCH_KEY=khong-can -e HANDIO_BENCH_KEY_HEADER=x-khong-dung \
    -e HANDIO_EVAL_SHA="${HANDIO_EVAL_SHA:-}" -e HANDIO_EVAL_SETTINGS="${HANDIO_EVAL_SETTINGS:-}" "$ANH" --only "$id" --k "$K" --out /ra > "$RA/$id/nhat-ky.txt" 2>&1 || true
  grep -E "✓|✗|→ đạt|bỏ qua" "$RA/$id/nhat-ky.txt" | sed "s/^/$id /" || echo "$id: không có kết quả, xem nhat-ky.txt"
}
export -f mot_bai; export RA TEN NET K ANH
if [ -n "$ONLY" ]; then BAI=${ONLY//,/ }; else BAI=$(grep -oE '^    id: "[0-9]{2}' labs/agent-eval/tasks.ts | grep -oE '[0-9]{2}$'); fi
printf '%s\n' $BAI | xargs -P "$SS" -I{} bash -c 'mot_bai {}'
docker run --rm --user "$(id -u)" -v "$RA":/ra "$ANH" --merge /ra
