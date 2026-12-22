#!/usr/bin/env python3
"""
r2a_lab.py - pipeline nhỏ để thử ý tưởng của R2ABench bằng Gemini API.

  generate : SRS -> PlantUML (temperature 0)
  eval     : L0 (cú pháp) + L1 (cấu trúc, so với tham chiếu) + L2 (LLM judge)

Cấu trúc dữ liệu giả định (chỉnh hàm load_project cho khớp dữ liệu figshare):
  data/<tên_dự_án>/srs.(json|md|txt)
  data/<tên_dự_án>/reference.puml

Cách chạy:
  pip install google-genai networkx
  export GEMINI_API_KEY=...        # lấy ở aistudio.google.com
  export GEN_MODEL=... ALIGN_MODEL=... JUDGE_MODEL=...   # tên model, xem trong AI Studio
  python r2a_lab.py generate --data data --out out --limit 3
  python r2a_lab.py eval     --data data --out out

Tùy chọn: cài Java + plantuml.jar rồi export PLANTUML_JAR=/đường/dẫn/plantuml.jar
để kiểm tra cú pháp thật sự (L0). Không có thì L0 chỉ kiểm tra parse được.
"""
import argparse, csv, json, os, re, subprocess, sys, time
from pathlib import Path
import networkx as nx

_client = None


# ----------------------------------------------------------------- LLM ----
class QuotaStop(Exception):
    pass


def llm(prompt, role="GEN", system=None, json_mode=False):
    """role: GEN | ALIGN | JUDGE -> đọc biến GEN_MODEL / ALIGN_MODEL / JUDGE_MODEL."""
    global _client
    from google import genai
    from google.genai import types
    model = os.environ.get(f"{role}_MODEL") or os.environ.get("GEMINI_MODEL")
    if not model:
        sys.exit(f"Hãy đặt biến môi trường {role}_MODEL (tên model trong AI Studio).")
    _client = _client or genai.Client()  # đọc GEMINI_API_KEY
    cfg = types.GenerateContentConfig(
        temperature=0,
        system_instruction=system,
        response_mime_type="application/json" if json_mode else None,
    )
    err = None
    for attempt in range(5):
        try:
            r = _client.models.generate_content(model=model, contents=prompt, config=cfg)
            time.sleep(float(os.environ.get("SLEEP", "2")))  # tránh rate limit free tier
            return r.text
        except Exception as e:  # rate limit, lỗi mạng...
            err = e
            if "429" in str(e) or "RESOURCE_EXHAUSTED" in str(e):
                if attempt >= 1:  # thử lại 1 lần rồi coi như hết quota, đỡ tốn request
                    raise QuotaStop(str(e))
            time.sleep(5 * 2 ** attempt)
    raise err


def parse_json(text):
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.M).strip()
    return json.loads(text)


# ------------------------------------------------------------- DATA ----
def load_project(d: Path):
    srs_f = next(p for p in sorted(d.iterdir()) if p.stem.lower().startswith("srs"))
    ref_f = next((p for p in d.glob("*.puml") if "ref" in p.stem.lower()), None)
    return srs_f.read_text(encoding="utf-8"), (ref_f.read_text(encoding="utf-8") if ref_f else None)


def extract_puml(text):
    m = re.search(r"@startuml.*?@enduml", text, re.S)
    return m.group(0) if m else None


# ------------------------------------------------------- GENERATE ----
SYS_GEN = "You are a software architect. Output ONLY valid PlantUML (@startuml ... @enduml)."
PROMPT_GEN = """Derive a component-level architecture view from the SRS below.
Requirements for the output:
- Use nested packages/nodes for layers (e.g. Frontend, Backend, Data, External).
- Use component / database / actor declarations for elements.
- Use directed arrows (-->) with short labels for dependencies and data flow.
- Include external systems and data stores mentioned in the SRS.
- Only include elements supported by the SRS; do not invent technologies.

SRS:
{srs}
"""


def cmd_generate(a):
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    projects = sorted(p for p in Path(a.data).iterdir() if p.is_dir())[: a.limit or None]
    for d in projects:
        target = out / f"{d.name}.puml"
        if target.exists():
            continue
        srs, _ = load_project(d)
        try:
            txt = llm(PROMPT_GEN.format(srs=srs), role="GEN", system=SYS_GEN)
        except QuotaStop:
            print("Hết quota. Tiến độ đã lưu, chạy lại lệnh này vào ngày mai."); return
        target.write_text(extract_puml(txt) or txt, encoding="utf-8")
        print("generated", d.name)


# ------------------------------------------------- PLANTUML PARSER ----
KW = r"(?:package|node|folder|frame|cloud|rectangle|component|database|queue|actor|artifact|interface|storage|boundary|control|entity|collections|usecase)"
EP = r'("[^"]+"|\[[^\]]+\]|[\w\.:]+)'
EDGE = re.compile(rf"^{EP}\s+(\S*(?:--|\.\.|->|<-)\S*)\s+{EP}")


def parse_puml(src):
    """Trả về (graph, leaves). Node id = đường dẫn lớp, ví dụ 'Backend::Auth'."""
    g, stack, alias, containers = nx.DiGraph(), [], {}, set()
    for raw in src.splitlines():
        line = raw.strip()
        if not line or line.startswith(("'", "@", "skinparam", "title", "left", "top", "!", "note", "legend")):
            continue
        if line == "}":
            if stack:
                stack.pop()
            continue
        m = re.match(rf"^{KW}\s+(.+?)\s*(\{{)?$", line)
        if m:
            body = re.sub(r"<<.*?>>|#\w+", "", m.group(1)).strip()
            name = al = None
            if (a := re.match(r'^"([^"]+)"\s+as\s+(\w+)$', body)):
                name, al = a.group(1), a.group(2)
            elif (a := re.match(r'^(\w+)\s+as\s+"([^"]+)"$', body)):
                al, name = a.group(1), a.group(2)
            elif (a := re.match(r"^\[([^\]]+)\]\s+as\s+(\w+)$", body)):
                name, al = a.group(1), a.group(2)
            elif (a := re.match(r'^"([^"]+)"$', body)) or (a := re.match(r"^(\w[\w\-]*)$", body)):
                name = al = a.group(1)
            else:
                continue
            parent = "::".join(stack)
            path = f"{parent}::{name}" if parent else name
            alias[al] = alias[name] = path
            g.add_node(path, layer=parent)
            if parent:
                containers.add(parent)
            if m.group(2):
                stack.append(name)
            continue
        e = EDGE.match(line.split(" : ")[0] if " : " in line else line)
        if e:
            s, arrow, t = e.groups()
            if arrow.startswith("<") and not arrow.endswith(">"):
                s, t = t, s
            ends = []
            for x in (s, t):
                x = x.strip('"[]')
                if x not in alias:
                    alias[x] = x
                    g.add_node(x, layer="")
                ends.append(alias[x])
            g.add_edge(*ends)
    leaves = [n for n in g.nodes if n not in containers]
    return g, leaves


# --------------------------------------------------------------- L0 ----
def l0(src):
    jar = os.environ.get("PLANTUML_JAR")
    if jar:
        p = subprocess.run(["java", "-jar", jar, "-syntax"], input=src, text=True, capture_output=True)
        if "ERROR" in p.stdout.upper():
            return False, None, None
    try:
        g, leaves = parse_puml(src)
    except Exception:
        return False, None, None
    return (len(leaves) >= 2), g, leaves


# --------------------------------------------------------------- L1 ----
SYS_ALIGN = "You align architecture components. Return ONLY JSON."
PROMPT_ALIGN = """Match leaf components of a GENERATED architecture to a REFERENCE architecture.
A match group may be one-to-one, split (one ref -> several gen) or merge (several ref -> one gen).
Only match components with the same responsibility. Leave unmatched ones out.
Also set layer_ok=true if the matched group sits in a semantically equivalent layer.

REFERENCE leaves (id: path):
{ref}

GENERATED leaves (id: path):
{gen}

Return JSON: {{"matches":[{{"ref":[ids],"gen":[ids],"layer_ok":true}}]}}"""


def l1(gen_g, gen_leaves, ref_g, ref_leaves):
    fmt = lambda L: "\n".join(f"{i}: {n}" for i, n in enumerate(L))
    res = parse_json(llm(PROMPT_ALIGN.format(ref=fmt(ref_leaves), gen=fmt(gen_leaves)),
                         role="ALIGN", system=SYS_ALIGN, json_mode=True))
    matches = [m for m in res.get("matches", []) if m.get("ref") and m.get("gen")]
    ref_grp, gen_grp = {}, {}
    for j, m in enumerate(matches):
        for i in m["ref"]:
            if 0 <= i < len(ref_leaves): ref_grp.setdefault(ref_leaves[i], set()).add(j)
        for i in m["gen"]:
            if 0 <= i < len(gen_leaves): gen_grp.setdefault(gen_leaves[i], set()).add(j)

    node_cov = len(ref_grp) / len(ref_leaves) if ref_leaves else 0
    gen_prec = len(gen_grp) / len(gen_leaves) if gen_leaves else 0
    layer_acc = sum(bool(m.get("layer_ok")) for m in matches) / len(matches) if matches else 0

    # cạnh chỉ xét giữa các nút lá
    gl, rl = set(gen_leaves), set(ref_leaves)
    ge = [(u, v) for u, v in gen_g.edges if u in gl and v in gl]
    re_ = [(u, v) for u, v in ref_g.edges if u in rl and v in rl]
    ok = lambda a, b, ga, gb: bool(ga.get(a, set()) & gb.get(b, set()))
    tp_gen = sum(any(ok(u, a, gen_grp, ref_grp) and ok(v, b, gen_grp, ref_grp) for a, b in re_) for u, v in ge)
    tp_ref = sum(any(ok(u, a, gen_grp, ref_grp) and ok(v, b, gen_grp, ref_grp) for u, v in ge) for a, b in re_)
    p = tp_gen / len(ge) if ge else 0
    r = tp_ref / len(re_) if re_ else 0
    f1 = 2 * p * r / (p + r) if p + r else 0

    # GED chuẩn hóa: nút khớp nhau có cùng nhãn nhóm
    def lab_graph(nodes, edges, grp, tag):
        G = nx.DiGraph()
        for n in nodes:
            G.add_node(n, lab=("g", tuple(sorted(grp[n]))) if n in grp else (tag, n))
        G.add_edges_from(edges)
        return G
    Gp, Gr = lab_graph(gen_leaves, ge, gen_grp, "gen"), lab_graph(ref_leaves, re_, ref_grp, "ref")
    ged = nx.graph_edit_distance(Gp, Gr, node_match=lambda a, b: a["lab"] == b["lab"], timeout=20)
    sp, sr = Gp.number_of_nodes() + len(ge), Gr.number_of_nodes() + len(re_)
    ged_acc = 100 * max(0, 1 - (ged if ged is not None else max(sp, sr)) / max(sp, sr, 1))

    orphan = sum(gen_g.degree(n) == 0 for n in gen_leaves) / len(gen_leaves) if gen_leaves else 0
    return dict(NodeCov=node_cov, GenPrec=gen_prec, EdgeP=p, EdgeR=r, EdgeF1=f1,
                Layer=layer_acc, GED=ged_acc, Orphan=orphan)


# --------------------------------------------------------------- L2 ----
SYS_JUDGE = "You are a strict software-architecture reviewer. Return ONLY JSON."
PROMPT_JUDGE = """Rate the generated architecture view (PlantUML) against the SRS, integer 1-5 each:
- completeness: covers key functional requirements, ASRs, external systems, data stores, constraints
- faithfulness: components/relations/technologies supported by the SRS (penalize invention)
- rationality: decomposition, dependencies, boundaries are architecturally plausible
- traceability: elements can be linked to requirements/ASRs/constraints
- readability: clear naming, organization, boundaries, relation labels
Also list "missing_asrs" (ASRs not reflected) and "unsupported" (invented elements).

SRS:
{srs}

VIEW:
{view}

Return JSON: {{"completeness":0,"faithfulness":0,"rationality":0,"traceability":0,"readability":0,
"missing_asrs":[],"unsupported":[],"comment":""}}"""


def l2(srs, view):
    return parse_json(llm(PROMPT_JUDGE.format(srs=srs, view=view), role="JUDGE", system=SYS_JUDGE, json_mode=True))


# ------------------------------------------------------------- EVAL ----
def cached(path, fn):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    val = fn()
    path.write_text(json.dumps(val, ensure_ascii=False), encoding="utf-8")
    return val


def cmd_eval(a):
    out = Path(a.out); cache = out / "cache"; cache.mkdir(exist_ok=True)
    rows, stopped = [], False
    for f in sorted(out.glob("*.puml")):
        srs, ref = load_project(Path(a.data) / f.stem)
        src = f.read_text(encoding="utf-8")
        ok, g, leaves = l0(src)
        row = {"project": f.stem, "L0_pass": int(ok)}
        if ok and not stopped:
            try:
                if a.stage in ("l1", "all") and ref:
                    rg, rleaves = parse_puml(ref)
                    row.update(cached(cache / f"{f.stem}.l1.json", lambda: l1(g, leaves, rg, rleaves)))
                if a.stage in ("l2", "all"):
                    j = cached(cache / f"{f.stem}.l2.json", lambda: l2(srs, src))
                    row.update({k: j.get(k) for k in ("completeness", "faithfulness", "rationality",
                                                      "traceability", "readability")})
                    row["n_missing_asr"] = len(j.get("missing_asrs", []))
                    row["n_unsupported"] = len(j.get("unsupported", []))
            except QuotaStop:
                stopped = True
                print("Hết quota. Kết quả đã chấm được lưu trong out/cache, chạy lại vào ngày mai.")
        rows.append(row)
        print(row)
    keys = sorted({k for r in rows for k in r}, key=lambda k: (k != "project", k))
    with open(Path(a.out) / "results.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=keys); w.writeheader(); w.writerows(rows)
    num = [k for k in keys if k != "project"]
    print("\n== Trung bình ==")
    for k in num:
        v = [r[k] for r in rows if isinstance(r.get(k), (int, float))]
        if v:
            print(f"{k:15s} {sum(v) / len(v):.3f}  (n={len(v)})")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn in (("generate", cmd_generate), ("eval", cmd_eval)):
        s = sub.add_parser(name)
        s.add_argument("--data", default="data")
        s.add_argument("--out", default="out")
        s.add_argument("--limit", type=int, default=0)
        s.add_argument("--stage", choices=["l1", "l2", "all"], default="all")
        s.set_defaults(fn=fn)
    args = ap.parse_args()
    args.fn(args)