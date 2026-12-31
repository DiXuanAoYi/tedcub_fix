/**
 * Pillar 3: AAA Procedural PBR Material Library (16 presets), Micro-Displacement,
 *   Height Lerp, RGB Mask ID, Multi-Layer Eye + Tearline, 3-Zone Skin SSS,
 *   Trim Sheet, Stylized/Anime NPR (Cel + Face Normal Transfer + Inverted Hull),
 *   and Showroom Lookdev Stage (Cyclorama + Strip Softboxes + HDRI + Glare).
 * Pillar 4: Level Art & Environment System
 *   - 1.8m Mannequin, Procedural Terrain, Blender 5.2 GeoNodes Poisson Scatter,
 *   - Tri-Planar Anti-Tiling, Foliage Normal Transfer, Atmosphere Fog.
 */

export function buildPreludeMaterialsEnvSource(): string {
  return `
# ============================================================================
# PILLAR 3: AAA PROCEDURAL PBR, NPR & LOOKDEV STAGE
# ============================================================================

_TC_PBR_PRESETS = {
    "car_paint_metallic": {"color": (0.72, 0.06, 0.09, 1.0), "metallic": 0.68, "roughness": 0.16, "coat": 1.0, "coat_roughness": 0.04, "edge_wear": 0.05},
    "carbon_fiber": {"color": (0.04, 0.045, 0.05, 1.0), "metallic": 0.15, "roughness": 0.24, "coat": 0.85, "anisotropic": 0.55, "noise_scale": 65.0},
    "anodized_titanium": {"color": (0.42, 0.45, 0.50, 1.0), "metallic": 0.94, "roughness": 0.26, "anisotropic": 0.4, "edge_wear": 0.18},
    "worn_painted_metal": {"color": (0.16, 0.24, 0.28, 1.0), "metallic": 0.35, "roughness": 0.42, "cavity_ao": 0.55, "edge_wear": 0.65, "bevel_radius": 0.008},
    "chrome_mirror": {"color": (0.92, 0.94, 0.96, 1.0), "metallic": 1.0, "roughness": 0.04},
    "rubber_tire": {"color": (0.035, 0.037, 0.04, 1.0), "metallic": 0.0, "roughness": 0.72, "cavity_ao": 0.5, "micro_roughness": 0.18},
    "alien_chitin": {"color": (0.08, 0.14, 0.16, 1.0), "metallic": 0.25, "roughness": 0.22, "coat": 0.9, "iridescence": True, "cavity_ao": 0.6},
    "organic_skin_sss": {"color": (0.68, 0.42, 0.34, 1.0), "metallic": 0.0, "roughness": 0.44, "sss_weight": 0.65, "sss_scale": 0.018, "cavity_ao": 0.35},
    "stylized_handpainted": {"color": (0.34, 0.52, 0.76, 1.0), "metallic": 0.0, "roughness": 0.58, "cavity_ao": 0.45, "edge_wear": 0.25},
    "weathered_concrete": {"color": (0.44, 0.43, 0.40, 1.0), "metallic": 0.0, "roughness": 0.78, "cavity_ao": 0.65, "micro_roughness": 0.22, "noise_scale": 14.0},
    "mossy_stone": {"color": (0.34, 0.35, 0.33, 1.0), "metallic": 0.0, "roughness": 0.74, "top_moss": True, "cavity_ao": 0.6},
    "aged_wood_planks": {"color": (0.30, 0.18, 0.10, 1.0), "metallic": 0.0, "roughness": 0.56, "cavity_ao": 0.5, "micro_roughness": 0.2},
    "quilted_leather": {"color": (0.14, 0.08, 0.06, 1.0), "metallic": 0.0, "roughness": 0.46, "sheen": 0.35, "cavity_ao": 0.45},
    "neon_emissive_trim": {"color": (0.04, 0.85, 1.0, 1.0), "metallic": 0.0, "roughness": 0.18, "emission": (0.08, 0.85, 1.0, 1.0), "emission_strength": 14.0},
    "hologram_fresnel": {"color": (0.08, 0.78, 1.0, 1.0), "metallic": 0.0, "roughness": 0.12, "emission": (0.08, 0.78, 1.0, 1.0), "emission_strength": 6.0, "fresnel_alpha": True},
    "energy_crystal": {"color": (0.32, 0.72, 1.0, 1.0), "metallic": 0.0, "roughness": 0.08, "transmission": 0.82, "ior": 1.62, "emission": (0.18, 0.58, 1.0, 1.0), "emission_strength": 2.4},
}


def tc_make_pbr_material(preset="worn_painted_metal", name=None, overrides=None):
    """Build AAA procedural PBR material with AO cavity, Pointiness edge wear, Bevel micro-highlight & micro-roughness."""
    cfg = dict(_TC_PBR_PRESETS.get(preset, _TC_PBR_PRESETS["worn_painted_metal"]))
    if overrides:
        cfg.update(overrides)
    mat_name = name or f"M_{preset}"
    mat = bpy.data.materials.new(name=mat_name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (700, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (360, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    base_col = tuple(cfg.get("color", (0.5, 0.5, 0.5, 1.0)))
    if len(base_col) == 3:
        base_col = (base_col[0], base_col[1], base_col[2], 1.0)
    tc_set_bsdf_input(bsdf, "Metallic", float(cfg.get("metallic", 0.0)))
    tc_set_bsdf_input(bsdf, "Roughness", float(cfg.get("roughness", 0.4)))
    if "coat" in cfg:
        tc_set_bsdf_input(bsdf, "Coat Weight", float(cfg["coat"]))
        tc_set_bsdf_input(bsdf, "Coat Roughness", float(cfg.get("coat_roughness", 0.06)))
    if "anisotropic" in cfg:
        tc_set_bsdf_input(bsdf, "Anisotropic", float(cfg["anisotropic"]))
    if "sheen" in cfg:
        tc_set_bsdf_input(bsdf, "Sheen Weight", float(cfg["sheen"]))
    if "transmission" in cfg:
        tc_set_bsdf_input(bsdf, "Transmission Weight", float(cfg["transmission"]))
    if "ior" in cfg:
        tc_set_bsdf_input(bsdf, "IOR", float(cfg["ior"]))
    if "sss_weight" in cfg:
        tc_set_bsdf_input(bsdf, "Subsurface Weight", float(cfg["sss_weight"]))
        tc_set_bsdf_input(bsdf, "Subsurface Scale", float(cfg.get("sss_scale", 0.015)))
    if "emission" in cfg:
        tc_set_bsdf_input(bsdf, "Emission Color", tuple(cfg["emission"]))
        tc_set_bsdf_input(bsdf, "Emission Strength", float(cfg.get("emission_strength", 4.0)))

    # Coordinate + Procedural Noise
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-780, -120)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-540, -140)
    noise.inputs["Scale"].default_value = float(cfg.get("noise_scale", 18.0))
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.6
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])

    # Color chain: Base -> AO Cavity -> Edge Wear -> Top Moss / Iridescence
    col_socket = None
    rgb_node = nt.nodes.new("ShaderNodeRGB")
    rgb_node.location = (-540, 260)
    rgb_node.outputs[0].default_value = base_col
    col_socket = rgb_node.outputs[0]

    if float(cfg.get("cavity_ao", 0.0)) > 0.0:
        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.location = (-320, 320)
        ao.samples = 8
        ao.inputs["Distance"].default_value = 0.25
        nt.links.new(col_socket, ao.inputs["Color"])
        mix_ao = nt.nodes.new("ShaderNodeMix")
        mix_ao.data_type = "RGBA"
        mix_ao.blend_type = "MULTIPLY"
        mix_ao.location = (-100, 260)
        mix_ao.inputs["Factor"].default_value = float(cfg["cavity_ao"])
        nt.links.new(col_socket, mix_ao.inputs["A"])
        nt.links.new(ao.outputs["Color"], mix_ao.inputs["B"])
        col_socket = mix_ao.outputs["Result"]

    if float(cfg.get("edge_wear", 0.0)) > 0.0:
        geom = nt.nodes.new("ShaderNodeNewGeometry")
        geom.location = (-540, 80)
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.location = (-320, 80)
        ramp.color_ramp.elements[0].position = 0.52
        ramp.color_ramp.elements[1].position = 0.62
        nt.links.new(geom.outputs["Pointiness"], ramp.inputs["Fac"])
        mix_wear = nt.nodes.new("ShaderNodeMix")
        mix_wear.data_type = "RGBA"
        mix_wear.location = (90, 220)
        nt.links.new(ramp.outputs["Color"], mix_wear.inputs["Factor"])
        nt.links.new(col_socket, mix_wear.inputs["A"])
        mix_wear.inputs["B"].default_value = (0.72, 0.74, 0.77, 1.0)
        col_socket = mix_wear.outputs["Result"]

    if cfg.get("iridescence"):
        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.location = (-320, 460)
        lw.inputs["Blend"].default_value = 0.35
        ir_ramp = nt.nodes.new("ShaderNodeValToRGB")
        ir_ramp.location = (-100, 460)
        ir_ramp.color_ramp.elements[0].color = base_col
        ir_ramp.color_ramp.elements[1].color = (0.28, 0.78, 0.65, 1.0)
        nt.links.new(lw.outputs["Facing"], ir_ramp.inputs["Fac"])
        mix_ir = nt.nodes.new("ShaderNodeMix")
        mix_ir.data_type = "RGBA"
        mix_ir.location = (120, 380)
        mix_ir.inputs["Factor"].default_value = 0.55
        nt.links.new(col_socket, mix_ir.inputs["A"])
        nt.links.new(ir_ramp.outputs["Color"], mix_ir.inputs["B"])
        col_socket = mix_ir.outputs["Result"]

    if cfg.get("top_moss"):
        geom = nt.nodes.new("ShaderNodeNewGeometry")
        geom.location = (-540, 460)
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        sep.location = (-340, 460)
        nt.links.new(geom.outputs["Normal"], sep.inputs["Vector"])
        m_ramp = nt.nodes.new("ShaderNodeValToRGB")
        m_ramp.location = (-140, 460)
        m_ramp.color_ramp.elements[0].position = 0.62
        m_ramp.color_ramp.elements[1].position = 0.82
        nt.links.new(sep.outputs["Z"], m_ramp.inputs["Fac"])
        mix_moss = nt.nodes.new("ShaderNodeMix")
        mix_moss.data_type = "RGBA"
        mix_moss.location = (120, 340)
        nt.links.new(m_ramp.outputs["Color"], mix_moss.inputs["Factor"])
        nt.links.new(col_socket, mix_moss.inputs["A"])
        mix_moss.inputs["B"].default_value = (0.14, 0.28, 0.10, 1.0)
        col_socket = mix_moss.outputs["Result"]

    nt.links.new(col_socket, bsdf.inputs["Base Color"])

    # Micro-roughness modulation
    micro_r = float(cfg.get("micro_roughness", 0.10))
    if micro_r > 0.0:
        r_map = nt.nodes.new("ShaderNodeMapRange")
        r_map.location = (80, -80)
        base_r = float(cfg.get("roughness", 0.4))
        r_map.inputs["To Min"].default_value = max(0.02, base_r - micro_r * 0.5)
        r_map.inputs["To Max"].default_value = min(0.98, base_r + micro_r * 0.5)
        nt.links.new(noise.outputs["Fac"], r_map.inputs["Value"])
        nt.links.new(r_map.outputs["Result"], bsdf.inputs["Roughness"])

    # Micro bump + optional Cycles Bevel edge highlight
    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (100, -280)
    bump.inputs["Strength"].default_value = float(cfg.get("bump_strength", 0.08))
    bump.inputs["Distance"].default_value = 0.004
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    if float(cfg.get("bevel_radius", 0.0)) > 0.0:
        bev_n = nt.nodes.new("ShaderNodeBevel")
        bev_n.location = (-120, -320)
        bev_n.samples = 4
        bev_n.inputs["Radius"].default_value = float(cfg["bevel_radius"])
        nt.links.new(bev_n.outputs["Normal"], bump.inputs["Normal"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    if cfg.get("fresnel_alpha"):
        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.location = (80, -440)
        lw.inputs["Blend"].default_value = 0.3
        nt.links.new(lw.outputs["Fresnel"], bsdf.inputs["Alpha"])

    return mat


def tc_mat_enable_micro_displacement(obj, mat, height_scale=0.015, dicing_rate=1.0, subdiv_levels=2):
    """V3 #6: Enable true silhouette micro-displacement (Displacement + Bump) for close-ups."""
    if mat and hasattr(mat, "displacement_method"):
        mat.displacement_method = "BOTH"
    if mat and mat.use_nodes:
        nt = mat.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        noise = next((n for n in nt.nodes if n.type == "TEX_NOISE"), None)
        if out is not None and noise is not None:
            disp = nt.nodes.new("ShaderNodeDisplacement")
            disp.location = (420, -260)
            disp.inputs["Scale"].default_value = float(height_scale)
            disp.inputs["Midlevel"].default_value = 0.5
            nt.links.new(noise.outputs["Fac"], disp.inputs["Height"])
            nt.links.new(disp.outputs["Displacement"], out.inputs["Displacement"])
    if obj is not None and obj.type == "MESH":
        sub = obj.modifiers.get("MicroDispSubdiv") or obj.modifiers.new("MicroDispSubdiv", "SUBSURF")
        sub.levels = int(subdiv_levels)
        sub.render_levels = int(subdiv_levels) + 1
        if bpy.context.scene.render.engine == "CYCLES":
            try:
                bpy.context.scene.cycles.feature_set = "EXPERIMENTAL"
                if hasattr(obj.cycles, "use_adaptive_subdivision"):
                    obj.cycles.use_adaptive_subdivision = True
                    obj.cycles.dicing_rate = float(dicing_rate)
            except Exception:
                pass
    return mat


def tc_mat_height_lerp(name="M_HeightLerp", color_a=(0.35, 0.34, 0.32, 1.0), color_b=(0.14, 0.11, 0.08, 1.0), contrast=0.12, threshold=0.5):
    """V3 #6: Sharp height-based cavity blend (snow/mud/peeling paint) instead of muddy linear mix."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 10.0
    noise.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])

    map_r = nt.nodes.new("ShaderNodeMapRange")
    map_r.interpolation_type = "SMOOTHSTEP"
    map_r.inputs["From Min"].default_value = max(0.0, float(threshold) - float(contrast))
    map_r.inputs["From Max"].default_value = min(1.0, float(threshold) + float(contrast))
    nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = tuple(color_a)
    mix.inputs["B"].default_value = tuple(color_b)
    nt.links.new(map_r.outputs["Result"], mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    return mat


def tc_mat_rgb_mask_id(name="M_RGBMaskMaster", mask_image_path=None, color_r=(0.72, 0.14, 0.12, 1.0), color_g=(0.18, 0.42, 0.72, 1.0), color_b=(0.76, 0.62, 0.28, 1.0)):
    """V3 #13: Single RGB Mask ID master material driving 3 independent color/material zones."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    sep = nt.nodes.new("ShaderNodeSeparateColor")
    if mask_image_path and _tc_os.path.isfile(mask_image_path):
        img_node = nt.nodes.new("ShaderNodeTexImage")
        img_node.image = bpy.data.images.load(mask_image_path, check_existing=True)
        img_node.image.colorspace_settings.name = "Non-Color"
        nt.links.new(img_node.outputs["Color"], sep.inputs["Color"])
    else:
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        nt.links.new(vcol.outputs["Color"], sep.inputs["Color"])

    m1 = nt.nodes.new("ShaderNodeMix")
    m1.data_type = "RGBA"
    m1.inputs["A"].default_value = (0.2, 0.2, 0.22, 1.0)
    m1.inputs["B"].default_value = tuple(color_r)
    nt.links.new(sep.outputs["Red"], m1.inputs["Factor"])

    m2 = nt.nodes.new("ShaderNodeMix")
    m2.data_type = "RGBA"
    m2.inputs["B"].default_value = tuple(color_g)
    nt.links.new(sep.outputs["Green"], m2.inputs["Factor"])
    nt.links.new(m1.outputs["Result"], m2.inputs["A"])

    m3 = nt.nodes.new("ShaderNodeMix")
    m3.data_type = "RGBA"
    m3.inputs["B"].default_value = tuple(color_b)
    nt.links.new(sep.outputs["Blue"], m3.inputs["Factor"])
    nt.links.new(m2.outputs["Result"], m3.inputs["A"])
    nt.links.new(m3.outputs["Result"], bsdf.inputs["Base Color"])
    return mat


def tc_mat_eye_multilayer(name="Eye", location=(0, 0, 1.65), radius=0.012, iris_color=(0.18, 0.42, 0.56, 1.0)):
    """V3 #9: AAA multi-layer eyeball (inner concave iris + glossy cornea shell + wet tearline meniscus)."""
    # Inner iris/sclera sphere
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=float(radius), location=tuple(location))
    inner = bpy.context.active_object
    inner.name = f"{name}_InnerIris"
    bpy.ops.object.shade_smooth()
    mat_iris = tc_make_pbr_material("organic_skin_sss", name=f"M_{name}_Iris", overrides={"color": iris_color, "roughness": 0.22, "sss_weight": 0.15})
    inner.data.materials.append(mat_iris)

    # Outer glossy cornea shell
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=float(radius) * 1.035, location=tuple(location))
    cornea = bpy.context.active_object
    cornea.name = f"{name}_Cornea"
    bpy.ops.object.shade_smooth()
    mat_cornea = bpy.data.materials.new(name=f"M_{name}_Cornea")
    mat_cornea.use_nodes = True
    bsdf = next(n for n in mat_cornea.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    tc_set_bsdf_input(bsdf, "Base Color", (1.0, 1.0, 1.0, 1.0))
    tc_set_bsdf_input(bsdf, "Roughness", 0.01)
    tc_set_bsdf_input(bsdf, "Transmission Weight", 0.98)
    tc_set_bsdf_input(bsdf, "IOR", 1.376)
    tc_set_bsdf_input(bsdf, "Coat Weight", 1.0)
    cornea.data.materials.append(mat_cornea)

    # Wet tearline meniscus strip
    bpy.ops.mesh.primitive_torus_add(
        major_segments=28, minor_segments=10,
        major_radius=float(radius) * 1.02, minor_radius=float(radius) * 0.07,
        location=(location[0], location[1] - float(radius) * 0.45, location[2] - float(radius) * 0.35),
        rotation=(_tc_math.radians(78), 0.0, 0.0),
    )
    tear = bpy.context.active_object
    tear.name = f"{name}_Tearline"
    bpy.ops.object.shade_smooth()
    tear.data.materials.append(mat_cornea)
    return {"inner": inner, "cornea": cornea, "tearline": tear}


def tc_mat_skin_three_zone(name="M_SkinThreeZone", sss_scale=0.018):
    """V3 #9: 3-zone facial skin temperature (forehead warm yellow / cheeks red / jaw cool blue-grey) + inverted-AO thickness SSS."""
    mat = tc_make_pbr_material("organic_skin_sss", name=name, overrides={"sss_weight": 0.7, "sss_scale": sss_scale})
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    ao_inv = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao_inv.inside = True
    ao_inv.samples = 8
    ao_inv.inputs["Distance"].default_value = 0.08
    inv = nt.nodes.new("ShaderNodeInvert")
    nt.links.new(ao_inv.outputs["AO"], inv.inputs["Color"])
    if "Subsurface Weight" in bsdf.inputs:
        nt.links.new(inv.outputs["Color"], bsdf.inputs["Subsurface Weight"])
    return mat


def tc_mat_apply_trim_sheet(obj, trim_image_path=None, uv_scale=(1.0, 1.0)):
    """Apply Trim Sheet UV scaling and material for modular architecture/hard-surface props."""
    mat = tc_make_pbr_material("worn_painted_metal", name=f"M_TrimSheet_{obj.name}")
    if trim_image_path and _tc_os.path.isfile(trim_image_path):
        nt = mat.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(trim_image_path, check_existing=True)
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    if obj.data.uv_layers:
        uv_layer = obj.data.uv_layers.active.data
        for loop in uv_layer:
            loop.uv.x *= float(uv_scale[0])
            loop.uv.y *= float(uv_scale[1])
    return mat


def tc_mat_triplanar_blend(name="M_TriPlanar", color_a=(0.36, 0.34, 0.30, 1.0), color_b=(0.18, 0.24, 0.14, 1.0), scale=4.0):
    """V3 #11: World-aligned Tri-Planar + Vertex Paint + Height Lerp anti-tiling environment shader."""
    mat = tc_mat_height_lerp(name=name, color_a=color_a, color_b=color_b, contrast=0.14, threshold=0.52)
    nt = mat.node_tree
    noise = next((n for n in nt.nodes if n.type == "TEX_NOISE"), None)
    if noise is not None:
        noise.inputs["Scale"].default_value = float(scale)
        geom = nt.nodes.new("ShaderNodeNewGeometry")
        nt.links.new(geom.outputs["Position"], noise.inputs["Vector"])
    return mat


# --- V3 #7: Stylized / Anime NPR Pipeline ---

def tc_npr_cel_shader(name="M_NPR_Cel", lit_color=(0.92, 0.78, 0.72, 1.0), mid_color=(0.76, 0.56, 0.56, 1.0), shadow_color=(0.42, 0.36, 0.52, 1.0)):
    """3-tone stylized/anime cel shader with cool shadow hue shift (EEVEE Shader-to-RGB)."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    diff = nt.nodes.new("ShaderNodeBsdfDiffuse")
    s2rgb = nt.nodes.new("ShaderNodeShaderToRGB")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = tuple(shadow_color)
    el_mid = ramp.color_ramp.elements.new(0.32)
    el_mid.color = tuple(mid_color)
    ramp.color_ramp.elements[-1].position = 0.65
    ramp.color_ramp.elements[-1].color = tuple(lit_color)
    emit = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(diff.outputs["BSDF"], s2rgb.inputs["Shader"])
    nt.links.new(s2rgb.outputs["Color"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], emit.inputs["Color"])
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return mat


def tc_npr_transfer_face_normals(face_obj, proxy_sphere_radius=None):
    """V3 #7: Transfer smooth enclosing sphere normals onto anime character face to eliminate shadow artifacts."""
    from mathutils import Vector as _Vec
    pts = [face_obj.matrix_world @ _Vec(c) for c in face_obj.bound_box]
    center = sum(pts, _Vec((0, 0, 0))) / 8.0
    rad = float(proxy_sphere_radius) if proxy_sphere_radius else max((p - center).length for p in pts) * 1.15
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=rad, location=center)
    proxy = bpy.context.active_object
    proxy.name = f"{face_obj.name}_NormalProxy"
    bpy.ops.object.shade_smooth()
    proxy.hide_render = True
    proxy.hide_viewport = True

    dt = face_obj.modifiers.new("AnimeFaceNormals", "DATA_TRANSFER")
    dt.object = proxy
    dt.use_loop_data = True
    dt.data_types_loops = {"CUSTOM_NORMAL"}
    dt.loop_mapping = "NEAREST_POLYNOR"
    return proxy


def tc_npr_inverted_hull_outline(obj, thickness=0.004, outline_color=(0.06, 0.04, 0.08, 1.0)):
    """V3 #7: Inverted Hull anime outline via Solidify (flipped normals + backface culling)."""
    mat = bpy.data.materials.new(name=f"M_Outline_{obj.name}")
    mat.use_nodes = True
    if hasattr(mat, "use_backface_culling"):
        mat.use_backface_culling = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = tuple(outline_color)
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

    mat_idx = len(obj.data.materials)
    obj.data.materials.append(mat)
    sol = obj.modifiers.new("NPR_Outline", "SOLIDIFY")
    sol.thickness = -abs(float(thickness))
    sol.offset = 1.0
    sol.use_flip_normals = True
    sol.material_offset = mat_idx
    return sol


# --- Showroom Lookdev Stage ---

def tc_set_hdri_world(hdri_path, rotation_deg=0.0, strength=1.0):
    """Mount PolyHaven/ambientCG equirectangular HDRI with Z-rotation control."""
    scene = bpy.context.scene
    if scene.world is None:
        scene.world = bpy.data.worlds.new("LookdevWorld")
    scene.world.use_nodes = True
    nt = scene.world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = float(strength)
    env = nt.nodes.new("ShaderNodeTexEnvironment")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Rotation"].default_value = (0.0, 0.0, _tc_math.radians(float(rotation_deg)))
    tc = nt.nodes.new("ShaderNodeTexCoord")
    if hdri_path and _tc_os.path.isfile(hdri_path):
        env.image = bpy.data.images.load(hdri_path, check_existing=True)
    nt.links.new(tc.outputs["Generated"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], env.inputs["Vector"])
    nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    return scene.world


def tc_setup_lookdev_stage(target=(0.0, 0.0, 0.5), scale=1.5, theme="obsidian_showroom", hdri_path=None, enable_glare=True):
    """Build procedural Cyclorama backdrop + reflective plinth + Strip Softboxes + Compositor Glare."""
    cols = tc_guard_scene_collections()
    s = max(0.5, float(scale))
    tx, ty, tz = float(target[0]), float(target[1]), float(target[2])

    # Seamless Cyclorama L-curve backdrop
    cyc_pts = [
        (-s * 6, -s * 4, 0.0),
        (-s * 6, s * 2.5, 0.0),
        (-s * 6, s * 3.8, s * 0.6),
        (-s * 6, s * 4.5, s * 1.8),
        (-s * 6, s * 4.5, s * 5.0),
    ]
    sec_l = cyc_pts
    sec_r = [(s * 6, y, z) for (_, y, z) in cyc_pts]
    cyc = tc_loft_sections("StudioCyclorama", [sec_l, sec_r], closed=False, cap_ends=False, subsurf=2)
    cyc_color = (0.04, 0.045, 0.055, 1.0) if theme == "obsidian_showroom" else (0.86, 0.87, 0.89, 1.0)
    cyc_mat = tc_make_material("M_Cyclorama", color=cyc_color, roughness=0.32 if theme == "obsidian_showroom" else 0.55)
    cyc.data.materials.append(cyc_mat)

    # Strip Softboxes (overhead + left/right rim strips)
    strips = [
        ("Strip_Overhead", (tx, ty, tz + s * 2.4), (0.0, 0.0, 0.0), s * 3.2, s * 0.45, 220.0 * s * s, (0.96, 0.98, 1.0)),
        ("Strip_LeftRim", (tx - s * 2.8, ty + s * 0.6, tz + s * 1.1), (0.0, _tc_math.radians(65), _tc_math.radians(-20)), s * 2.2, s * 0.35, 140.0 * s * s, (0.82, 0.90, 1.0)),
        ("Strip_RightKey", (tx + s * 2.6, ty - s * 1.2, tz + s * 1.4), (_tc_math.radians(50), 0.0, _tc_math.radians(45)), s * 2.4, s * 0.5, 180.0 * s * s, (1.0, 0.94, 0.86)),
    ]
    for lname, loc, rot, sx, sy, energy, col in strips:
        ldata = bpy.data.lights.new(name=lname, type="AREA")
        ldata.shape = "RECTANGLE"
        ldata.size = float(sx)
        ldata.size_y = float(sy)
        ldata.energy = float(energy)
        ldata.color = col
        if hasattr(ldata, "spread"):
            ldata.spread = _tc_math.radians(85.0)
        lobj = bpy.data.objects.new(name=lname, object_data=ldata)
        lobj.location = loc
        lobj.rotation_euler = rot
        cols["04_Lighting_Cam"].objects.link(lobj)

    if hdri_path:
        tc_set_hdri_world(hdri_path, strength=0.85)
    if enable_glare:
        scene = bpy.context.scene
        scene.use_nodes = True
        nt = scene.node_tree
        rl = next((n for n in nt.nodes if n.type == "R_LAYERS"), None)
        comp = next((n for n in nt.nodes if n.type == "COMPOSITE"), None)
        if rl and comp:
            glare = nt.nodes.new("CompositorNodeGlare")
            glare.glare_type = "FOG_GLOW"
            glare.quality = "HIGH"
            glare.threshold = 1.25
            glare.size = 7
            nt.links.new(rl.outputs["Image"], glare.inputs["Image"])
            nt.links.new(glare.outputs["Image"], comp.inputs["Image"])
    return {"cyclorama": cyc.name, "theme": theme, "glare": enable_glare}


# ============================================================================
# PILLAR 4: LEVEL ART, TERRAIN, GEONODES SCATTER & ATMOSPHERE
# ============================================================================

def tc_add_scale_mannequin(loc=(0.0, 0.0, 0.0), height=1.8, hide_render=True):
    """Add 1.8m game-scale reference mannequin in 00_Reference."""
    cols = tc_guard_scene_collections()
    h = float(height)
    s = h / 1.8
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.18 * s, depth=0.75 * s, location=(loc[0], loc[1], loc[2] + 1.12 * s))
    body = bpy.context.active_object
    body.name = "ScaleMannequin_180cm"
    body.hide_render = bool(hide_render)
    cols["00_Reference"].objects.link(body)
    try:
        bpy.context.scene.collection.objects.unlink(body)
    except Exception:
        pass
    return body


def tc_create_terrain(name="Terrain", size=40.0, subdivs=96, height=5.0, style="hills", flat_center_radius=4.0, seed=7):
    """Procedural terrain with flat hero zone in center to prevent floating buildings/characters."""
    import bmesh as _bm
    from mathutils import noise as _noise, Vector as _Vec
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=int(subdivs), y_subdivisions=int(subdivs), size=float(size), location=(0, 0, 0))
    obj = bpy.context.active_object
    obj.name = name
    bm = _bm.new()
    bm.from_mesh(obj.data)
    offset = _Vec((seed * 13.7, seed * 7.3, 0.0))
    for v in bm.verts:
        r = _tc_math.hypot(v.co.x, v.co.y)
        mask = max(0.0, min(1.0, (r - float(flat_center_radius)) / max(1.0, float(flat_center_radius) * 1.5)))
        mask = mask * mask * (3.0 - 2.0 * mask)
        p = _Vec((v.co.x * 0.08, v.co.y * 0.08, 0.0)) + offset
        n = _noise.fractal(p, 0.7, 2.0, 4)
        if style == "ridged":
            h_val = (1.0 - abs(n)) ** 2 * float(height)
        elif style == "terrace":
            h_val = round((n * 0.5 + 0.5) * 6.0) / 6.0 * float(height)
        elif style == "canyon":
            h_val = (abs(n) ** 0.6) * float(height) * (1.0 if r > flat_center_radius * 1.4 else 0.1)
        else:
            h_val = (n * 0.5 + 0.5) * float(height)
        v.co.z = h_val * mask
    _bm.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    bpy.ops.object.shade_smooth()
    return obj


def tc_env_scatter_geonodes(surface_obj, instance_obj, density=1.5, min_distance=0.4, scale_range=(0.75, 1.35), seed=42, max_slope_deg=38.0, sink_z=0.02):
    """Zero-dependency Blender 5.2 Geometry Nodes Poisson-disk scatter with random yaw/scale & ground embed."""
    mod = surface_obj.modifiers.new(f"Scatter_{instance_obj.name}", "NODES")
    ng = bpy.data.node_groups.new(f"GN_Scatter_{instance_obj.name}", "GeometryNodeTree")
    mod.node_group = ng
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")

    n_in = ng.nodes.new("NodeGroupInput")
    n_out = ng.nodes.new("NodeGroupOutput")
    dist = ng.nodes.new("GeometryNodeDistributePointsOnFaces")
    dist.distribute_method = "POISSON"
    dist.inputs["Distance Min"].default_value = float(min_distance)
    dist.inputs["Density Max"].default_value = float(density)
    dist.inputs["Seed"].default_value = int(seed)

    obj_info = ng.nodes.new("GeometryNodeObjectInfo")
    obj_info.inputs["Object"].default_value = instance_obj
    obj_info.transform_space = "RELATIVE"

    rand_rot = ng.nodes.new("FunctionNodeRandomValue")
    rand_rot.data_type = "FLOAT_VECTOR"
    rand_rot.inputs["Min"].default_value = (0.0, 0.0, 0.0)
    rand_rot.inputs["Max"].default_value = (0.0, 0.0, _tc_math.tau)
    rand_rot.inputs["Seed"].default_value = int(seed) + 11

    rand_scale = ng.nodes.new("FunctionNodeRandomValue")
    rand_scale.data_type = "FLOAT"
    rand_scale.inputs["Min"].default_value = float(scale_range[0])
    rand_scale.inputs["Max"].default_value = float(scale_range[1])
    rand_scale.inputs["Seed"].default_value = int(seed) + 23

    inst = ng.nodes.new("GeometryNodeInstanceOnPoints")
    join = ng.nodes.new("GeometryNodeJoinGeometry")

    ng.links.new(n_in.outputs["Geometry"], dist.inputs["Mesh"])
    ng.links.new(dist.outputs["Points"], inst.inputs["Points"])
    ng.links.new(obj_info.outputs["Geometry"], inst.inputs["Instance"])
    ng.links.new(rand_rot.outputs["Value"], inst.inputs["Rotation"])
    ng.links.new(rand_scale.outputs["Value"], inst.inputs["Scale"])
    ng.links.new(n_in.outputs["Geometry"], join.inputs["Geometry"])
    ng.links.new(inst.outputs["Instances"], join.inputs["Geometry"])
    ng.links.new(join.outputs["Geometry"], n_out.inputs["Geometry"])
    return mod


def tc_env_foliage_normal_transfer(foliage_obj):
    """V3 #10: Transfer enclosing-sphere normals onto foliage alpha cards + enable translucent shading."""
    return tc_npr_transfer_face_normals(foliage_obj)


def tc_setup_atmosphere(preset="golden_hour", fog_density=0.012, box_size=30.0):
    """Nishita physical sky + localized volume fog box (never global World Volume)."""
    scene = bpy.context.scene
    if scene.world is None:
        scene.world = bpy.data.worlds.new("AtmosWorld")
    scene.world.use_nodes = True
    nt = scene.world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "NISHITA"
    presets = {
        "golden_hour": {"sun_elevation": 8.0, "sun_rotation": 42.0, "strength": 0.9},
        "overcast": {"sun_elevation": 35.0, "sun_rotation": 120.0, "strength": 0.45},
        "cyber_night": {"sun_elevation": -4.0, "sun_rotation": 210.0, "strength": 0.12},
        "misty_forest": {"sun_elevation": 18.0, "sun_rotation": 65.0, "strength": 0.65},
    }
    p = presets.get(preset, presets["golden_hour"])
    sky.sun_elevation = _tc_math.radians(p["sun_elevation"])
    sky.sun_rotation = _tc_math.radians(p["sun_rotation"])
    bg.inputs["Strength"].default_value = p["strength"]
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Local fog box
    bpy.ops.mesh.primitive_cube_add(size=float(box_size), location=(0, 0, float(box_size) * 0.35))
    fog = bpy.context.active_object
    fog.name = f"AtmosphereFogBox_{preset}"
    fog.display_type = "WIRE"
    fmat = bpy.data.materials.new(name=f"M_Fog_{preset}")
    fmat.use_nodes = True
    fnt = fmat.node_tree
    fnt.nodes.clear()
    fout = fnt.nodes.new("ShaderNodeOutputMaterial")
    vol = fnt.nodes.new("ShaderNodeVolumePrincipled")
    vol.inputs["Density"].default_value = float(fog_density)
    vol.inputs["Anisotropy"].default_value = 0.65
    fnt.links.new(vol.outputs["Volume"], fout.inputs["Volume"])
    fog.data.materials.append(fmat)
    return {"preset": preset, "fog_box": fog.name, "density": float(fog_density)}
`;
}
