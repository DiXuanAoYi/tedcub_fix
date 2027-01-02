import test from "node:test";
import assert from "node:assert/strict";
import {
  extractArtifactsFromMessage,
  extractRoomMediaSequence,
  isLikelyLocalFilePath,
  sliceRoomMediaWindow,
} from "./artifact-extractor";
import { isDeliverablePath, isNonDeliverableToolPath } from "../utils/deliverable-files";
import type { ChatMessage } from "../api";

test("recognizes Windows absolute paths for 3D models and Sculta scripts", () => {
  assert.equal(
    isLikelyLocalFilePath("C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\xiaozhu.sculta"),
    true,
  );
  assert.equal(
    isLikelyLocalFilePath("C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\xiaozhu.glb"),
    true,
  );
  assert.equal(
    isLikelyLocalFilePath("C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\preview_quad_v1.png"),
    true,
  );
  assert.equal(isDeliverablePath("C:\\work\\xiaozhu.glb"), true);
  assert.equal(isDeliverablePath("C:\\work\\preview_quad_v1.png"), true);
});

test("extracts Windows markdown file links cleanly as markdown-link artifacts", () => {
  const msg = {
    id: "m1",
    roomId: "r1",
    role: "assistant",
    content: [
      "三视图建模 v1 已完成：",
      "- [可编辑源文件 xiaozhu.sculta](C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\xiaozhu.sculta)",
      "- [GLB 模型 xiaozhu.glb](C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\xiaozhu.glb)",
      "- [四视角预览图 preview_quad_v1.png](C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\preview_quad_v1.png)",
    ].join("\n"),
    createdAt: new Date().toISOString(),
  } as unknown as ChatMessage;

  const arts = extractArtifactsFromMessage(msg, { includeToolSteps: false });
  assert.equal(arts.length, 3);
  assert.deepEqual(
    arts.map((a) => ({ label: a.label, source: a.source, ext: a.ext })),
    [
      { label: "可编辑源文件 xiaozhu.sculta", source: "markdown-link", ext: ".sculta" },
      { label: "GLB 模型 xiaozhu.glb", source: "markdown-link", ext: ".glb" },
      { label: "四视角预览图 preview_quad_v1.png", source: "markdown-link", ext: ".png" },
    ],
  );
});

test("tool-step extraction ignores read-only image inspections, directory listings, downloads, and ref_ crops", () => {
  assert.equal(isNonDeliverableToolPath("C:\\Users\\13727\\Downloads\\微信图片_20261229094430.png"), true);
  assert.equal(isNonDeliverableToolPath("C:\\Users\\13727\\Documents\\Tedcub\\yingzao\\audit\\ref_front_head.png"), true);
  assert.equal(isNonDeliverableToolPath("C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\preview_quad_v1.png"), false);

  const msg = {
    id: "m2",
    roomId: "r1",
    role: "assistant",
    content: "已完成渲染。",
    createdAt: new Date().toISOString(),
    meta: {
      steps: [
        {
          kind: "tool",
          label: "read_file",
          detail: "…/Downloads/微信图片_20261229094430.png",
          outputPreview: "<path>C:\\Users\\13727\\Downloads\\微信图片_20261229094430.png</path>\n<type>image</type>",
        },
        {
          kind: "tool",
          label: "run_command",
          detail: "Get-ChildItem 'C:\\Users\\13727\\Documents\\Tedcub\\sculta-walle'",
          outputPreview: "C:\\Users\\13727\\Documents\\Tedcub\\sculta-walle\\walle_quad.png",
        },
        {
          kind: "tool",
          label: "run_command",
          detail: "python inspect_ref.py",
          outputPreview: "C:\\Users\\13727\\Documents\\Tedcub\\yingzao\\audit\\ref_front_head.png",
        },
        {
          kind: "tool",
          label: "run_command",
          detail: "sculta eval xiaozhu.sculta --export preview_quad_v1.png",
          outputPreview: "Saved C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\preview_quad_v1.png",
        },
      ],
    },
  } as unknown as ChatMessage;

  const arts = extractArtifactsFromMessage(msg, { includeToolSteps: true });
  assert.deepEqual(
    arts.map((a) => a.path),
    ["C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\work\\sculta-xiaozhu\\preview_quad_v1.png"],
  );
});

test("extractRoomMediaSequence includes fileMutations and tool-step fallback deliverables for prev/next navigation", () => {
  const msgWithMutations = {
    id: "m3",
    roomId: "r1",
    segmentId: "seg_003",
    role: "assistant",
    content: "已生成渲染图 `ironman_hero.png` 和 `ironman_bust.png`。",
    createdAt: new Date().toISOString(),
    meta: {
      fileMutations: [
        { path: "C:\\work\\delivery_v26\\renders\\ironman_hero.png", action: "write" },
        { path: "C:\\work\\delivery_v26\\renders\\ironman_bust.png", action: "write" },
      ],
    },
  } as unknown as ChatMessage;

  const msgWithToolStepFallback = {
    id: "m4",
    roomId: "r1",
    segmentId: "seg_003",
    role: "assistant",
    content: "重烘完成：`ironman_baked_hero.png`、`ironman_baked_bust.png`。",
    createdAt: new Date().toISOString(),
    meta: {
      steps: [
        {
          kind: "tool",
          label: "run_command",
          detail: "blender --background --python render.py",
          outputPreview:
            "Saved C:\\work\\delivery_v26\\renders\\ironman_baked_hero.png and C:\\work\\delivery_v26\\renders\\ironman_baked_bust.png",
        },
      ],
    },
  } as unknown as ChatMessage;

  const seq = extractRoomMediaSequence([msgWithMutations, msgWithToolStepFallback]);
  assert.equal(seq.length, 4);
  const win = sliceRoomMediaWindow(seq, "C:\\work\\delivery_v26\\renders\\ironman_baked_hero.png", 16);
  assert.equal(win.items.length, 4);
  assert.equal(win.currentIndex, 2);
});
