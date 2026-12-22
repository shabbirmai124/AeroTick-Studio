import { createHash } from "node:crypto";
import { BinOp } from "./ast.js";
import { MirInst, MirProgram, MirSystem, SoAStateLayout } from "./mir.js";

export type NumericMode = "Float64" | "Fixed64";

const Q32_SHIFT = 32n;
const Q32_SCALE = 4_294_967_296.0;
const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

function wrapI64(n: bigint): bigint {
  return BigInt.asIntN(64, n);
}

function toFixed64(v: number): bigint {
  if (!Number.isFinite(v)) return 0n;
  const scaled = Math.round(v * Q32_SCALE);
  if (!Number.isFinite(scaled)) return 0n;
  if (scaled >= Number(I64_MAX)) return I64_MAX;
  if (scaled <= Number(I64_MIN)) return I64_MIN;
  return BigInt(scaled);
}

function fromFixed64(q: bigint): number {
  return Number(q) / Q32_SCALE;
}

function mulFixed64(a: bigint, b: bigint): bigint {
  return wrapI64((a * b) >> Q32_SHIFT);
}

function divFixed64(a: bigint, b: bigint): bigint {
  if (b === 0n) return 0n;
  return wrapI64((a << Q32_SHIFT) / b);
}

type RegVal =
  | { kind: "Scalar"; v: number }
  | { kind: "Vec3"; v: [number, number, number] }
  | { kind: "Quat"; v: [number, number, number, number] }
  | { kind: "Mat3"; v: [number, number, number, number, number, number, number, number, number] };

function asScalar(r: RegVal): number {
  return r.kind === "Scalar" ? r.v : r.v[0];
}

function asVec3(r: RegVal): [number, number, number] {
  if (r.kind === "Vec3") return r.v;
  if (r.kind === "Scalar") return [r.v, r.v, r.v];
  if (r.kind === "Quat") return [r.v[1], r.v[2], r.v[3]];
  return [r.v[0], r.v[1], r.v[2]];
}

function asQuat(r: RegVal): [number, number, number, number] {
  if (r.kind === "Quat") return r.v;
  if (r.kind === "Vec3") return [0, r.v[0], r.v[1], r.v[2]];
  if (r.kind === "Scalar") return [r.v, 0, 0, 0];
  return [1, 0, 0, 0];
}

function asMat3(
  r: RegVal,
): [number, number, number, number, number, number, number, number, number] {
  if (r.kind === "Mat3") return r.v;
  if (r.kind === "Scalar") return [r.v, 0, 0, 0, r.v, 0, 0, 0, r.v];
  return [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

function quatMul(
  a: [number, number, number, number],
  b: [number, number, number, number],
): [number, number, number, number] {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}

function quatNorm(q: [number, number, number, number]): [number, number, number, number] {
  const n = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  if (n === 0) return [1, 0, 0, 0];
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

function quatRotate(
  q: [number, number, number, number],
  v: [number, number, number],
): [number, number, number] {
  const qn = quatNorm(q);
  const tmp = quatMul(qn, [0, v[0], v[1], v[2]]);
  const out = quatMul(tmp, [qn[0], -qn[1], -qn[2], -qn[3]]);
  return [out[1], out[2], out[3]];
}

function quatIntegrate(
  q: [number, number, number, number],
  omega: [number, number, number],
  dt: number,
): [number, number, number, number] {
  const dq = quatMul(q, [0, omega[0], omega[1], omega[2]]);
  const half = 0.5 * dt;
  return quatNorm([
    q[0] + dq[0] * half,
    q[1] + dq[1] * half,
    q[2] + dq[2] * half,
    q[3] + dq[3] * half,
  ]);
}

function mat3MulVec3(m: number[], v: [number, number, number]): [number, number, number] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

function mat3MulMat3(
  a: number[],
  b: number[],
): [number, number, number, number, number, number, number, number, number] {
  const out: [number, number, number, number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0,
  ];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

function mat3Inv(
  m: number[],
): [number, number, number, number, number, number, number, number, number] {
  const c00 = m[4] * m[8] - m[5] * m[7];
  const c01 = m[5] * m[6] - m[3] * m[8];
  const c02 = m[3] * m[7] - m[4] * m[6];
  const det = m[0] * c00 + m[1] * c01 + m[2] * c02;
  if (Math.abs(det) < 1e-18) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const inv = 1.0 / det;
  return [
    c00 * inv,
    (m[2] * m[7] - m[1] * m[8]) * inv,
    (m[1] * m[5] - m[2] * m[4]) * inv,
    c01 * inv,
    (m[0] * m[8] - m[2] * m[6]) * inv,
    (m[2] * m[3] - m[0] * m[5]) * inv,
    c02 * inv,
    (m[1] * m[6] - m[0] * m[7]) * inv,
    (m[0] * m[4] - m[1] * m[3]) * inv,
  ];
}

function scalarBinop(a: number, b: number, op: BinOp, mode: NumericMode): number {
  if (mode === "Fixed64") {
    const qa = toFixed64(a);
    const qb = toFixed64(b);
    switch (op) {
      case "Add": return fromFixed64(wrapI64(qa + qb));
      case "Sub": return fromFixed64(wrapI64(qa - qb));
      case "Mul": return fromFixed64(mulFixed64(qa, qb));
      case "Div": return fromFixed64(divFixed64(qa, qb));
      case "Pow": return Math.pow(a, b);
      case "Eq": return qa === qb ? 1 : 0;
      case "Ne": return qa !== qb ? 1 : 0;
      case "Lt": return qa < qb ? 1 : 0;
      case "Le": return qa <= qb ? 1 : 0;
      case "Gt": return qa > qb ? 1 : 0;
      case "Ge": return qa >= qb ? 1 : 0;
    }
  }
  switch (op) {
    case "Add": return a + b;
    case "Sub": return a - b;
    case "Mul": return a * b;
    case "Div": return b === 0 ? 0 : a / b;
    case "Pow": return Math.pow(a, b);
    case "Eq": return a === b ? 1 : 0;
    case "Ne": return a !== b ? 1 : 0;
    case "Lt": return a < b ? 1 : 0;
    case "Le": return a <= b ? 1 : 0;
    case "Gt": return a > b ? 1 : 0;
    case "Ge": return a >= b ? 1 : 0;
  }
}

type SoABuffer = Map<string, Float64Array>;

function allocBuf(layout: SoAStateLayout, count: number): SoABuffer {
  const map: SoABuffer = new Map();
  for (const f of layout.fields) {
    map.set(f.name, new Float64Array(count * f.lanes));
  }
  return map;
}

function hashBytesHex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function encodeBufferCanonical(layout: SoAStateLayout, buf: SoABuffer): Buffer {
  let totalDoubles = 0;
  for (const f of layout.fields) totalDoubles += buf.get(f.name)?.length ?? 0;
  const out = Buffer.allocUnsafe(totalDoubles * 8);
  let off = 0;
  for (const f of layout.fields) {
    const arr = buf.get(f.name);
    if (!arr) continue;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i] === 0 ? 0 : arr[i];
      out.writeDoubleLE(v, off);
      off += 8;
    }
  }
  return out;
}

const REPLAY_MAGIC = Buffer.from("AERORPL1", "ascii");

export interface VmCheckpoint {
  tick: number;
  simTime: number;
  count: number;
  stateName: string;
  rawBytes: Buffer;
  sha256Hex: string;
}

export function checkpointToBytes(cp: VmCheckpoint): Buffer {
  const nameBytes = Buffer.from(cp.stateName, "utf8");
  const total = 8 + 8 + 8 + 8 + 4 + nameBytes.length + 8 + cp.rawBytes.length + 64;
  const buf = Buffer.allocUnsafe(total);
  let pos = 0;
  REPLAY_MAGIC.copy(buf, pos); pos += 8;
  buf.writeBigUInt64LE(BigInt(cp.tick), pos); pos += 8;
  buf.writeDoubleLE(cp.simTime, pos); pos += 8;
  buf.writeBigUInt64LE(BigInt(cp.count), pos); pos += 8;
  buf.writeUInt32LE(nameBytes.length, pos); pos += 4;
  nameBytes.copy(buf, pos); pos += nameBytes.length;
  buf.writeBigUInt64LE(BigInt(cp.rawBytes.length), pos); pos += 8;
  cp.rawBytes.copy(buf, pos); pos += cp.rawBytes.length;
  Buffer.from(cp.sha256Hex, "ascii").copy(buf, pos);
  return buf;
}

export function checkpointFromBytes(buf: Buffer): VmCheckpoint {
  let pos = 0;
  const check = (len: number) => {
    if (pos + len > buf.length) throw new Error("Checkpoint state layout mismatch");
  };
  check(8);
  if (!buf.subarray(pos, pos + 8).equals(REPLAY_MAGIC)) throw new Error("Checkpoint state layout mismatch");
  pos += 8;
  check(8); const tick = Number(buf.readBigUInt64LE(pos)); pos += 8;
  check(8); const simTime = buf.readDoubleLE(pos); pos += 8;
  if (!Number.isFinite(simTime)) throw new Error("Checkpoint state layout mismatch");
  check(8); const count = Number(buf.readBigUInt64LE(pos)); pos += 8;
  check(4); const nameLen = buf.readUInt32LE(pos); pos += 4;
  check(nameLen); const stateName = buf.subarray(pos, pos + nameLen).toString("utf8"); pos += nameLen;
  check(8); const rawLen = Number(buf.readBigUInt64LE(pos)); pos += 8;
  check(rawLen); const rawBytes = Buffer.from(buf.subarray(pos, pos + rawLen)); pos += rawLen;
  check(64); const sha256Hex = buf.subarray(pos, pos + 64).toString("ascii"); pos += 64;
  if (pos !== buf.length || hashBytesHex(rawBytes) !== sha256Hex) {
    throw new Error("Checkpoint state layout mismatch");
  }
  return { tick, simTime, count, stateName, rawBytes, sha256Hex };
}

function execInsts(
  insts: MirInst[],
  readIdx: number,
  writeIdx: number,
  dt: number,
  mode: NumericMode,
  prev: SoABuffer,
  next: SoABuffer,
  regs: Map<string, RegVal>,
): string | undefined {
  for (const inst of insts) {
    switch (inst.kind) {
      case "ConstF64":
        regs.set(inst.dst, { kind: "Scalar", v: inst.value });
        break;
      case "LoadParam":
        regs.set(inst.dst, { kind: "Scalar", v: dt });
        break;
      case "ConstVec3": {
        const vx = regs.get(inst.x);
        const vy = regs.get(inst.y);
        const vz = regs.get(inst.z);
        regs.set(inst.dst, {
          kind: "Vec3",
          v: [vx ? asScalar(vx) : 0, vy ? asScalar(vy) : 0, vz ? asScalar(vz) : 0],
        });
        break;
      }
      case "ConstQuat": {
        const vw = regs.get(inst.w);
        const vx = regs.get(inst.x);
        const vy = regs.get(inst.y);
        const vz = regs.get(inst.z);
        regs.set(inst.dst, {
          kind: "Quat",
          v: [vw ? asScalar(vw) : 1, vx ? asScalar(vx) : 0, vy ? asScalar(vy) : 0, vz ? asScalar(vz) : 0],
        });
        break;
      }
      case "ConstMat3": {
        const m: [number, number, number, number, number, number, number, number, number] = [
          0, 0, 0, 0, 0, 0, 0, 0, 0,
        ];
        for (let i = 0; i < 9; i++) {
          const el = regs.get(inst.elems[i]);
          m[i] = el ? asScalar(el) : 0;
        }
        regs.set(inst.dst, { kind: "Mat3", v: m });
        break;
      }
      case "LoadSoA": {
        const buf = inst.isNext ? next : prev;
        const idx = inst.isNext ? writeIdx : readIdx;
        const arr = buf.get(inst.field);
        if (!arr) break;
        if (inst.mirType === "vec3_simd4") {
          const b = idx * 4;
          regs.set(inst.dst, { kind: "Vec3", v: [arr[b], arr[b + 1], arr[b + 2]] });
        } else if (inst.mirType === "quat_simd4") {
          const b = idx * 4;
          regs.set(inst.dst, { kind: "Quat", v: [arr[b], arr[b + 1], arr[b + 2], arr[b + 3]] });
        } else if (inst.mirType === "mat3_simd12") {
          const b = idx * 12;
          regs.set(inst.dst, {
            kind: "Mat3",
            v: [
              arr[b], arr[b + 1], arr[b + 2],
              arr[b + 4], arr[b + 5], arr[b + 6],
              arr[b + 8], arr[b + 9], arr[b + 10],
            ],
          });
        } else {
          regs.set(inst.dst, { kind: "Scalar", v: arr[idx] });
        }
        break;
      }
      case "StoreSoA": {
        const arr = next.get(inst.field);
        const val = regs.get(inst.src);
        if (!arr || !val) break;
        if (inst.mirType === "vec3_simd4") {
          const v = asVec3(val);
          const b = writeIdx * 4;
          arr[b] = v[0]; arr[b + 1] = v[1]; arr[b + 2] = v[2]; arr[b + 3] = 0;
        } else if (inst.mirType === "quat_simd4") {
          const q = asQuat(val);
          const b = writeIdx * 4;
          arr[b] = q[0]; arr[b + 1] = q[1]; arr[b + 2] = q[2]; arr[b + 3] = q[3];
        } else if (inst.mirType === "mat3_simd12") {
          const m = asMat3(val);
          const b = writeIdx * 12;
          arr[b] = m[0]; arr[b + 1] = m[1]; arr[b + 2] = m[2]; arr[b + 3] = 0;
          arr[b + 4] = m[3]; arr[b + 5] = m[4]; arr[b + 6] = m[5]; arr[b + 7] = 0;
          arr[b + 8] = m[6]; arr[b + 9] = m[7]; arr[b + 10] = m[8]; arr[b + 11] = 0;
        } else {
          arr[writeIdx] = asScalar(val);
        }
        break;
      }
      case "VecExtract": {
        const v = regs.get(inst.vec);
        if (!v) break;
        const s =
          v.kind === "Vec3" ? v.v[Math.min(2, inst.lane)]
          : v.kind === "Quat" ? v.v[Math.min(3, inst.lane)]
          : asScalar(v);
        regs.set(inst.dst, { kind: "Scalar", v: s });
        break;
      }
      case "Select": {
        const cv = regs.get(inst.cond);
        const chosen = regs.get(cv && asScalar(cv) !== 0 ? inst.thenVal : inst.elseVal);
        if (chosen) regs.set(inst.dst, chosen);
        break;
      }
      case "UnaryNeg": {
        const val = regs.get(inst.src);
        if (!val) break;
        if (val.kind === "Scalar") regs.set(inst.dst, { kind: "Scalar", v: -val.v });
        else if (val.kind === "Vec3") regs.set(inst.dst, { kind: "Vec3", v: [-val.v[0], -val.v[1], -val.v[2]] });
        else if (val.kind === "Quat") regs.set(inst.dst, { kind: "Quat", v: [-val.v[0], -val.v[1], -val.v[2], -val.v[3]] });
        else regs.set(inst.dst, { kind: "Mat3", v: val.v.map((e) => -e) as typeof val.v });
        break;
      }
      case "BinOp": {
        const l = regs.get(inst.lhs);
        const r = regs.get(inst.rhs);
        if (!l || !r) break;
        let out: RegVal;
        if (l.kind === "Vec3" && r.kind === "Vec3") {
          out = {
            kind: "Vec3",
            v: [
              scalarBinop(l.v[0], r.v[0], inst.op, mode),
              scalarBinop(l.v[1], r.v[1], inst.op, mode),
              scalarBinop(l.v[2], r.v[2], inst.op, mode),
            ],
          };
        } else if (l.kind === "Vec3" && r.kind === "Scalar") {
          out = {
            kind: "Vec3",
            v: [
              scalarBinop(l.v[0], r.v, inst.op, mode),
              scalarBinop(l.v[1], r.v, inst.op, mode),
              scalarBinop(l.v[2], r.v, inst.op, mode),
            ],
          };
        } else if (l.kind === "Scalar" && r.kind === "Vec3") {
          out = {
            kind: "Vec3",
            v: [
              scalarBinop(l.v, r.v[0], inst.op, mode),
              scalarBinop(l.v, r.v[1], inst.op, mode),
              scalarBinop(l.v, r.v[2], inst.op, mode),
            ],
          };
        } else if (l.kind === "Quat" && r.kind === "Quat" && inst.op === "Mul") {
          out = { kind: "Quat", v: quatMul(l.v, r.v) };
        } else if (l.kind === "Mat3" && r.kind === "Vec3" && inst.op === "Mul") {
          out = { kind: "Vec3", v: mat3MulVec3(l.v, r.v) };
        } else if (l.kind === "Mat3" && r.kind === "Mat3" && inst.op === "Mul") {
          out = { kind: "Mat3", v: mat3MulMat3(l.v, r.v) };
        } else if (l.kind === "Mat3" && r.kind === "Mat3") {
          out = {
            kind: "Mat3",
            v: l.v.map((e, i) => scalarBinop(e, r.v[i], inst.op, mode)) as typeof l.v,
          };
        } else if (l.kind === "Mat3" && r.kind === "Scalar") {
          out = { kind: "Mat3", v: l.v.map((e) => scalarBinop(e, r.v, inst.op, mode)) as typeof l.v };
        } else if (l.kind === "Scalar" && r.kind === "Mat3") {
          out = { kind: "Mat3", v: r.v.map((e) => scalarBinop(l.v, e, inst.op, mode)) as typeof r.v };
        } else {
          out = { kind: "Scalar", v: scalarBinop(asScalar(l), asScalar(r), inst.op, mode) };
        }
        regs.set(inst.dst, out);
        break;
      }
      case "Call": {
        const vals = inst.args.map((a) => regs.get(a)).filter((x): x is RegVal => x !== undefined);
        if (inst.intrinsic === "assert_approx" && vals.length === 3) {
          const [a, b, tol] = vals;
          let ok = false;
          if (a.kind === "Scalar" && b.kind === "Scalar" && tol.kind === "Scalar") {
            ok = Math.abs(a.v - b.v) <= tol.v;
          } else if (a.kind === "Vec3" && b.kind === "Vec3" && tol.kind === "Vec3") {
            ok =
              Math.abs(a.v[0] - b.v[0]) <= tol.v[0] &&
              Math.abs(a.v[1] - b.v[1]) <= tol.v[1] &&
              Math.abs(a.v[2] - b.v[2]) <= tol.v[2];
          } else if (a.kind === "Quat" && b.kind === "Quat" && tol.kind === "Quat") {
            ok = [0, 1, 2, 3].every((i) => Math.abs(a.v[i] - b.v[i]) <= tol.v[i]);
          }
          if (!ok) {
            return `assertion failed: ${JSON.stringify(a)} != ${JSON.stringify(b)} (tol ${JSON.stringify(tol)})`;
          }
          regs.set(inst.dst, { kind: "Scalar", v: 1 });
          break;
        }
        let res: RegVal = { kind: "Scalar", v: 0 };
        const fn = inst.intrinsic;
        if (fn === "norm" && vals[0]?.kind === "Vec3") {
          const v = vals[0].v;
          res = { kind: "Scalar", v: Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) };
        } else if (fn === "norm" && vals[0]?.kind === "Quat") {
          const q = vals[0].v;
          res = { kind: "Scalar", v: Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]) };
        } else if (fn === "normalize" && vals[0]?.kind === "Vec3") {
          const v = vals[0].v;
          const m = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
          res = { kind: "Vec3", v: m === 0 ? [0, 0, 0] : [v[0] / m, v[1] / m, v[2] / m] };
        } else if ((fn === "normalize" || fn === "quat_norm") && vals[0]?.kind === "Quat") {
          res = { kind: "Quat", v: quatNorm(vals[0].v) };
        } else if (fn === "quat_conj" && vals[0]?.kind === "Quat") {
          const q = vals[0].v;
          res = { kind: "Quat", v: [q[0], -q[1], -q[2], -q[3]] };
        } else if (fn === "quat_rotate" && vals[0]?.kind === "Quat" && vals[1]?.kind === "Vec3") {
          res = { kind: "Vec3", v: quatRotate(vals[0].v, vals[1].v) };
        } else if (fn === "quat_integrate" && vals[0]?.kind === "Quat" && vals[1]?.kind === "Vec3" && vals[2]?.kind === "Scalar") {
          res = { kind: "Quat", v: quatIntegrate(vals[0].v, vals[1].v, vals[2].v) };
        } else if (fn === "mat3_diag" && vals.length === 3) {
          res = {
            kind: "Mat3",
            v: [asScalar(vals[0]), 0, 0, 0, asScalar(vals[1]), 0, 0, 0, asScalar(vals[2])],
          };
        } else if (fn === "mat3_from_quat" && vals[0]?.kind === "Quat") {
          const [w, x, y, z] = quatNorm(vals[0].v);
          res = {
            kind: "Mat3",
            v: [
              1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
              2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
              2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
            ],
          };
        } else if (fn === "mat3_transpose" && vals[0]?.kind === "Mat3") {
          const m = vals[0].v;
          res = { kind: "Mat3", v: [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]] };
        } else if (fn === "mat3_inv" && vals[0]?.kind === "Mat3") {
          res = { kind: "Mat3", v: mat3Inv(vals[0].v) };
        } else if (fn === "dot" && vals[0]?.kind === "Vec3" && vals[1]?.kind === "Vec3") {
          const a = vals[0].v, b = vals[1].v;
          res = { kind: "Scalar", v: a[0] * b[0] + a[1] * b[1] + a[2] * b[2] };
        } else if (fn === "cross" && vals[0]?.kind === "Vec3" && vals[1]?.kind === "Vec3") {
          const a = vals[0].v, b = vals[1].v;
          res = {
            kind: "Vec3",
            v: [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
          };
        } else if (fn === "sqrt" && vals[0]) res = { kind: "Scalar", v: Math.sqrt(Math.max(0, asScalar(vals[0]))) };
        else if (fn === "cbrt" && vals[0]) res = { kind: "Scalar", v: Math.cbrt(asScalar(vals[0])) };
        else if (fn === "sin" && vals[0]) res = { kind: "Scalar", v: Math.sin(asScalar(vals[0])) };
        else if (fn === "cos" && vals[0]) res = { kind: "Scalar", v: Math.cos(asScalar(vals[0])) };
        else if (fn === "tan" && vals[0]) res = { kind: "Scalar", v: Math.tan(asScalar(vals[0])) };
        else if (fn === "atan2" && vals[0] && vals[1]) res = { kind: "Scalar", v: Math.atan2(asScalar(vals[0]), asScalar(vals[1])) };
        else if (fn === "abs" && vals[0]) {
          res =
            vals[0].kind === "Vec3"
              ? { kind: "Vec3", v: [Math.abs(vals[0].v[0]), Math.abs(vals[0].v[1]), Math.abs(vals[0].v[2])] }
              : { kind: "Scalar", v: Math.abs(asScalar(vals[0])) };
        } else if (fn === "min" && vals[0] && vals[1]) res = { kind: "Scalar", v: Math.min(asScalar(vals[0]), asScalar(vals[1])) };
        else if (fn === "max" && vals[0] && vals[1]) res = { kind: "Scalar", v: Math.max(asScalar(vals[0]), asScalar(vals[1])) };
        else if (fn === "clamp" && vals.length === 3) {
          res = { kind: "Scalar", v: Math.min(asScalar(vals[2]), Math.max(asScalar(vals[1]), asScalar(vals[0]))) };
        } else if (fn === "select" && vals.length === 3) {
          res = asScalar(vals[0]) !== 0 ? vals[1] : vals[2];
        }
        regs.set(inst.dst, res);
        break;
      }
      case "ForLoop": {
        for (let i = inst.start; i < inst.end; i++) {
          regs.set(`%loop_${inst.varName}`, { kind: "Scalar", v: i });
          const err = execInsts(inst.body, readIdx, writeIdx, dt, mode, prev, next, regs);
          if (err) return err;
        }
        break;
      }
      case "Branch": {
        const cv = regs.get(inst.cond);
        const branch = cv && asScalar(cv) !== 0 ? inst.thenInsts : inst.elseInsts;
        if (branch) {
          const err = execInsts(branch, readIdx, writeIdx, dt, mode, prev, next, regs);
          if (err) return err;
        }
        break;
      }
    }
  }
  return undefined;
}

export class DeterministicVm {
  readonly system: MirSystem;
  readonly layout: SoAStateLayout;
  readonly count: number;
  readonly dt: number;
  readonly mode: NumericMode;
  private prevBuf: SoABuffer;
  private nextBuf: SoABuffer;
  tick = 0;
  simTime = 0;

  constructor(mir: MirProgram, count: number, dt: number, mode: NumericMode) {
    if (!Number.isFinite(dt) || dt <= 0) throw new Error("Timestep must be finite and greater than zero");
    const system = mir.systems[0];
    if (!system) throw new Error("MIR program has no runnable system");
    const layout = mir.layouts.find((l) => l.stateName === system.stateName);
    if (!layout) throw new Error(`State layout '${system.stateName}' missing`);
    this.system = system;
    this.layout = layout;
    this.count = Math.max(1, count);
    this.dt = dt;
    this.mode = mode;
    this.prevBuf = allocBuf(layout, this.count);
    this.nextBuf = allocBuf(layout, this.count);
    this.seedInitialState();
  }

  seedInitialState(): void {
    this.tick = 0;
    this.simTime = 0;
    const isOrbital = this.layout.stateName.toLowerCase().includes("orbit");
    const isAscent = this.layout.stateName.toLowerCase().includes("ascent");
    const isRocket = this.layout.fields.some((f) => f.name === "fuel_rate" || f.name === "drag_k");
    const isQuad = this.layout.fields.some((f) => f.name === "altitude" || f.name === "integral_err");

    for (let i = 0; i < this.count; i++) {
      const spread = i === 0 ? 0 : (i % 16) * 0.5;
      for (const f of this.layout.fields) {
        const arr = this.prevBuf.get(f.name);
        if (!arr) continue;
        const base = i * f.lanes;
        if (f.mirType === "vec3_simd4") {
          if (f.name === "pos") {
            arr[base] = isOrbital ? 6_771_000 : spread;
            arr[base + 1] = isOrbital || isRocket ? 0 : 120 + spread;
            arr[base + 2] = 0;
          } else if (f.name === "vel") {
            arr[base] = isOrbital ? 0 : isAscent ? 14 : 28 + (i % 5) * 1.2;
            arr[base + 1] = isOrbital ? 8_450 : isRocket ? 0 : 42;
            arr[base + 2] = 0;
          } else if (f.name === "thrust") {
            arr[base] = 0;
            arr[base + 1] = isAscent ? 34_000 : isRocket ? 24_000 : 1_180;
            arr[base + 2] = 0;
          } else if (f.name === "omega") {
            arr[base] = isAscent ? 0 : 0.02 * (i % 3);
            arr[base + 1] = 0;
            arr[base + 2] = isAscent ? -0.014 : 0.05;
          }
          arr[base + 3] = 0;
        } else if (f.mirType === "quat_simd4") {
          arr[base] = 1; arr[base + 1] = 0; arr[base + 2] = 0; arr[base + 3] = 0;
        } else if (f.mirType === "mat3_simd12") {
          arr[base] = 120; arr[base + 5] = 120; arr[base + 10] = 45;
        } else {
          const vals: Record<string, number> = {
            mass: isRocket ? 1_200 : isQuad ? 1.8 : 100,
            fuel_rate: isAscent ? 24.0 : 4.2,
            drag_k: isAscent ? 0.22 : 0.32,
            cd: 0.45,
            area: 1.2,
            rho: 1.225,
            mu: 3.986_004_418e14,
            altitude: 1.0,
            target_alt: 10.0,
            vz: 0,
            integral_err: 0,
            prev_err: 0,
          };
          arr[base] = f.name in vals ? vals[f.name] : 1.0;
        }
      }
    }
  }

  stepTick(): void {
    const regs = new Map<string, RegVal>();
    for (let i = 0; i < this.count; i++) {
      regs.clear();
      execInsts(this.system.insts, i, i, this.dt, this.mode, this.prevBuf, this.nextBuf, regs);
    }
    const tmp = this.prevBuf;
    this.prevBuf = this.nextBuf;
    this.nextBuf = tmp;
    this.tick++;
    this.simTime += this.dt;
  }

  stateSha256Hex(): string {
    return hashBytesHex(encodeBufferCanonical(this.layout, this.prevBuf));
  }

  saveCheckpoint(): VmCheckpoint {
    const rawBytes = encodeBufferCanonical(this.layout, this.prevBuf);
    return {
      tick: this.tick,
      simTime: this.simTime,
      count: this.count,
      stateName: this.layout.stateName,
      rawBytes,
      sha256Hex: hashBytesHex(rawBytes),
    };
  }

  restoreCheckpoint(cp: VmCheckpoint): void {
    let expectedDoubles = 0;
    for (const f of this.layout.fields) expectedDoubles += f.lanes * this.count;
    if (
      cp.stateName !== this.layout.stateName ||
      cp.count !== this.count ||
      !Number.isFinite(cp.simTime) ||
      expectedDoubles * 8 !== cp.rawBytes.length ||
      hashBytesHex(cp.rawBytes) !== cp.sha256Hex
    ) {
      throw new Error("Checkpoint state layout mismatch");
    }
    const restored = allocBuf(this.layout, this.count);
    let off = 0;
    for (const f of this.layout.fields) {
      const arr = restored.get(f.name);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        arr[i] = cp.rawBytes.readDoubleLE(off);
        off += 8;
      }
    }
    this.prevBuf = restored;
    this.tick = cp.tick;
    this.simTime = cp.simTime;
  }

  readEntity0Vec3(field: string): [number, number, number] | undefined {
    const arr = this.prevBuf.get(field);
    if (!arr || arr.length < 3) return undefined;
    return [arr[0], arr[1], arr[2]];
  }

  readEntity0Quat(field: string): [number, number, number, number] | undefined {
    const arr = this.prevBuf.get(field);
    if (!arr || arr.length < 4) return undefined;
    return [arr[0], arr[1], arr[2], arr[3]];
  }

  readEntity0Scalar(field: string): number | undefined {
    const arr = this.prevBuf.get(field);
    if (!arr || arr.length < 1) return undefined;
    return arr[0];
  }
}

export interface TestCaseReport {
  name: string;
  passed: boolean;
  message?: string;
}

export function runMirTests(mir: MirProgram): TestCaseReport[] {
  const empty: SoABuffer = new Map();
  const emptyNext: SoABuffer = new Map();
  return mir.tests.map((t) => {
    const regs = new Map<string, RegVal>();
    const err = execInsts(t.insts, 0, 0, 0, "Float64", empty, emptyNext, regs);
    return { name: t.name, passed: err === undefined, message: err };
  });
}
