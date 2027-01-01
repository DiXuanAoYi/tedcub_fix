/**
 * PILLAR 15 (V4.2): Parametric GeoNodes template library built with a name-based node builder.
 * Templates: instance_along_curve, scatter_on_surface, array_grid, array_radial,
 * wall_modular, wall_slab, stairs, fence. All expose their key parameters as modifier inputs
 * (change them with tc_gn_set_input). Sockets are linked BY NAME + TYPE, never by index.
 * NOTE: no backticks or dollar-brace sequences below (this is embedded in a TS template literal).
 */

export function buildPreludeGeoNodesSource(): string {
  return `
# ============================================================================
# PILLAR 15: GEONODES TEMPLATE LIBRARY (name-linked, parametric, 5.2-safe)
# ============================================================================

class _TcGN:
    """Tiny name-based GeoNodes builder."""

    def __init__(self, name):
        self.ng = bpy.data.node_groups.new(name, "GeometryNodeTree")
        self.iface = self.ng.interface
        self.iface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
        self.exposed = {}
        self.gin = None
        self.gout = None

    def expose(self, name, stype, default, mn=None, mx=None):
        it = self.iface.new_socket(name, in_out="INPUT", socket_type=stype)
        try:
            it.default_value = default
        except Exception:
            pass
        if mn is not None:
            try:
                it.min_value = mn
            except Exception:
                pass
        if mx is not None:
            try:
                it.max_value = mx
            except Exception:
                pass
        self.exposed[name] = it.identifier
        return it

    def begin(self):
        self.iface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
        self.gin = self.ng.nodes.new("NodeGroupInput")
        self.gout = self.ng.nodes.new("NodeGroupOutput")

    def gi(self, name):
        return self.s(self.gin, name, out=True)

    def n(self, idname, **props):
        node = self.ng.nodes.new(idname)
        for k, v in props.items():
            setattr(node, k, v)
        return node

    def s(self, node, name, out=False, t=None):
        socks = node.outputs if out else node.inputs
        cands = [x for x in socks if x.name == name and getattr(x, "enabled", True)]
        if t is not None:
            cands = [x for x in cands if x.type == t]
        if not cands:
            raise KeyError("no socket " + name + " (" + str(t) + ") on " + node.bl_idname + " have " + str([(x.name, x.type, getattr(x, "enabled", True)) for x in socks]))
        return cands[0]

    def put(self, target, src):
        """Link when src is a NodeSocket, else assign default_value."""
        if hasattr(src, "node") and hasattr(src, "is_output"):
            self.ng.links.new(src, target)
        else:
            target.default_value = src

    def menu(self, node, name, value):
        self.s(node, name).default_value = value

    def math(self, op, a, b=None, c=None):
        node = self.n("ShaderNodeMath", operation=op)
        self.put(node.inputs[0], a)
        if b is not None:
            self.put(node.inputs[1], b)
        if c is not None:
            self.put(node.inputs[2], c)
        return node.outputs[0]

    def vmath(self, op, a, b=None):
        node = self.n("ShaderNodeVectorMath", operation=op)
        self.put(node.inputs[0], a)
        if b is not None:
            self.put(node.inputs[1], b)
        return node.outputs[0]

    def xyz(self, x=0.0, y=0.0, z=0.0):
        node = self.n("ShaderNodeCombineXYZ")
        self.put(node.inputs[0], x)
        self.put(node.inputs[1], y)
        self.put(node.inputs[2], z)
        return node.outputs[0]

    def rand_float(self, mn, mx, seed, idsock=None):
        node = self.n("FunctionNodeRandomValue", data_type="FLOAT")
        self.put(self.s(node, "Min", t="VALUE"), mn)
        self.put(self.s(node, "Max", t="VALUE"), mx)
        self.put(self.s(node, "Seed"), seed)
        if idsock is not None:
            self.put(self.s(node, "ID"), idsock)
        return self.s(node, "Value", out=True, t="VALUE")

    def rand_int(self, mn, mx, seed, idsock=None):
        node = self.n("FunctionNodeRandomValue", data_type="INT")
        self.put(self.s(node, "Min", t="INT"), mn)
        self.put(self.s(node, "Max", t="INT"), mx)
        self.put(self.s(node, "Seed"), seed)
        if idsock is not None:
            self.put(self.s(node, "ID"), idsock)
        return self.s(node, "Value", out=True, t="INT")

    def euler_rot(self, x=0.0, y=0.0, z=0.0):
        node = self.n("FunctionNodeEulerToRotation")
        self.put(node.inputs[0], self.xyz(x, y, z))
        return node.outputs[0]

    def rotate_rot(self, rot, by, space="LOCAL"):
        node = self.n("FunctionNodeRotateRotation", rotation_space=space)
        self.put(self.s(node, "Rotation"), rot)
        self.put(self.s(node, "Rotate By"), by)
        return node.outputs[0]

    def tangent_rotation(self, axis="X"):
        tan = self.n("GeometryNodeInputTangent")
        al = self.n("FunctionNodeAlignRotationToVector", axis=axis)
        self.put(self.s(al, "Vector"), self.s(tan, "Tangent", out=True))
        return self.s(al, "Rotation", out=True)

    def join(self, geos):
        j = self.n("GeometryNodeJoinGeometry")
        for g in geos:
            self.ng.links.new(g, j.inputs[0])
        return j.outputs[0]

    def instance_on(self, points, inst_geo, rotation=None, scale=None, pick=False, index=None):
        node = self.n("GeometryNodeInstanceOnPoints")
        self.put(self.s(node, "Points"), points)
        self.put(self.s(node, "Instance"), inst_geo)
        if pick:
            self.s(node, "Pick Instance").default_value = True
            if index is not None:
                self.put(self.s(node, "Instance Index"), index)
        if rotation is not None:
            self.put(self.s(node, "Rotation"), rotation)
        if scale is not None:
            self.put(self.s(node, "Scale"), scale)
        return self.s(node, "Instances", out=True)

    def translate_inst(self, inst, vec):
        node = self.n("GeometryNodeTranslateInstances")
        self.put(self.s(node, "Instances"), inst)
        self.put(self.s(node, "Translation"), vec)
        return self.s(node, "Instances", out=True)

    def transform(self, geo, translation=None, scale=None):
        node = self.n("GeometryNodeTransform")
        self.put(self.s(node, "Geometry"), geo)
        if translation is not None:
            self.put(self.s(node, "Translation"), translation)
        if scale is not None:
            self.put(self.s(node, "Scale"), scale)
        return self.s(node, "Geometry", out=True)

    def cube(self, size):
        node = self.n("GeometryNodeMeshCube")
        self.put(self.s(node, "Size"), size)
        return self.s(node, "Mesh", out=True)

    def instance_source(self, instances, group_name, hide_source=True):
        """Return (geometry_socket, pick_bool, count). Accepts one object or a list of objects."""
        objs = list(instances) if isinstance(instances, (list, tuple)) else [instances]
        if hide_source:
            for o in objs:
                try:
                    o.hide_set(True)
                    o.hide_render = True
                except Exception:
                    pass
        if len(objs) == 1:
            node = self.n("GeometryNodeObjectInfo")
            node.transform_space = "ORIGINAL"
            self.s(node, "Object").default_value = objs[0]
            return self.s(node, "Geometry", out=True), False, 1
        col = bpy.data.collections.new(group_name + "_Src")
        for o in objs:
            col.objects.link(o)
        node = self.n("GeometryNodeCollectionInfo")
        node.transform_space = "ORIGINAL"
        self.s(node, "Collection").default_value = col
        self.s(node, "Separate Children").default_value = True
        self.s(node, "Reset Children").default_value = True
        return self.s(node, "Instances", out=True), True, len(objs)

    def finish(self, host, geo_out, group_name, extra=None):
        self.ng.links.new(geo_out, self.s(self.gout, "Geometry"))
        mod = host.modifiers.new(group_name, "NODES")
        mod.node_group = self.ng
        rep = {"object": host.name, "modifier": mod.name, "node_group": self.ng.name, "inputs": dict(self.exposed)}
        if extra:
            rep.update(extra)
        return rep


def _tc_gn_jitter_scale(b, base, jitter, seed, idsock=None):
    """Uniform scale vector = base * (1 + jitter * rand(-1,1))."""
    r = b.rand_float(-1.0, 1.0, seed, idsock)
    f = b.math("ADD", b.math("MULTIPLY", r, jitter), 1.0)
    f = b.math("MULTIPLY", f, base)
    return b.xyz(f, f, f)


def tc_gn_instance_along_curve(curve_obj, instance_obj, count=10, align_to_tangent=True,
                               group_name="TC_InstanceAlongCurve", scale=1.0, jitter_scale=0.0,
                               jitter_rot_deg=0.0, seed=0, spacing_length=0.0, hide_source=True):
    """Instance object(s) along a curve. spacing_length>0 switches to fixed-length spacing.
    Exposed inputs: Count, Spacing Length, Scale, Scale Jitter, Yaw Jitter (deg), Seed."""
    b = _TcGN(group_name)
    b.expose("Count", "NodeSocketInt", int(count), 1, 100000)
    b.expose("Spacing Length", "NodeSocketFloat", float(spacing_length), 0.0, 1000.0)
    b.expose("Scale", "NodeSocketFloat", float(scale), 0.001, 1000.0)
    b.expose("Scale Jitter", "NodeSocketFloat", float(jitter_scale), 0.0, 1.0)
    b.expose("Yaw Jitter", "NodeSocketFloat", float(jitter_rot_deg), 0.0, 360.0)
    b.expose("Seed", "NodeSocketInt", int(seed))
    b.begin()
    res = b.n("GeometryNodeResampleCurve")
    b.put(b.s(res, "Curve"), b.gi("Geometry"))
    use_len = float(spacing_length) > 0.0
    b.menu(res, "Mode", "Length" if use_len else "Count")
    b.put(b.s(res, "Count"), b.gi("Count"))
    b.put(b.s(res, "Length"), b.gi("Spacing Length"))
    src, pick, n_src = b.instance_source(instance_obj, group_name, hide_source)
    idx = b.n("GeometryNodeInputIndex")
    idsock = idx.outputs[0]
    pick_index = b.rand_int(0, max(0, n_src - 1), b.gi("Seed"), idsock) if pick else None
    rot = b.tangent_rotation("X") if align_to_tangent else None
    yaw = b.math("RADIANS", b.rand_float(-1.0, 1.0, b.math("ADD", b.gi("Seed"), 7), idsock))
    yaw = b.math("MULTIPLY", yaw, b.gi("Yaw Jitter"))
    jit = b.euler_rot(0.0, 0.0, yaw)
    rot = b.rotate_rot(rot, jit) if rot is not None else jit
    sc = _tc_gn_jitter_scale(b, b.gi("Scale"), b.gi("Scale Jitter"), b.gi("Seed"), idsock)
    inst = b.instance_on(b.s(res, "Curve", out=True), src, rotation=rot, scale=sc, pick=pick, index=pick_index)
    rep = b.finish(curve_obj, inst, group_name, {"count": int(count)})
    rep["count_input_id"] = b.exposed["Count"]
    return rep


def tc_gn_scatter_on_surface(surface_obj, instances, density=2.0, seed=0, scale=1.0, jitter_scale=0.3,
                             yaw_jitter_deg=360.0, tilt_jitter_deg=5.0, min_distance=0.0,
                             align_to_normal=True, group_name="TC_ScatterOnSurface", hide_source=True,
                             keep_surface=True):
    """Scatter one or many objects over a mesh surface (random or Poisson-disk when min_distance>0).
    Exposed: Density, Seed, Scale, Scale Jitter, Yaw Jitter, Tilt Jitter, Min Distance."""
    b = _TcGN(group_name)
    b.expose("Density", "NodeSocketFloat", float(density), 0.0, 100000.0)
    b.expose("Seed", "NodeSocketInt", int(seed))
    b.expose("Scale", "NodeSocketFloat", float(scale), 0.001, 1000.0)
    b.expose("Scale Jitter", "NodeSocketFloat", float(jitter_scale), 0.0, 1.0)
    b.expose("Yaw Jitter", "NodeSocketFloat", float(yaw_jitter_deg), 0.0, 360.0)
    b.expose("Tilt Jitter", "NodeSocketFloat", float(tilt_jitter_deg), 0.0, 90.0)
    b.expose("Min Distance", "NodeSocketFloat", float(min_distance), 0.0, 100.0)
    b.begin()
    poisson = float(min_distance) > 0.0
    dist = b.n("GeometryNodeDistributePointsOnFaces", distribute_method="POISSON" if poisson else "RANDOM")
    b.put(b.s(dist, "Mesh"), b.gi("Geometry"))
    b.put(b.s(dist, "Seed"), b.gi("Seed"))
    if poisson:
        b.put(b.s(dist, "Distance Min"), b.gi("Min Distance"))
        b.put(b.s(dist, "Density Max"), b.gi("Density"))
    else:
        b.put(b.s(dist, "Density"), b.gi("Density"))
    src, pick, n_src = b.instance_source(instances, group_name, hide_source)
    idx = b.n("GeometryNodeInputIndex")
    idsock = idx.outputs[0]
    pick_index = b.rand_int(0, max(0, n_src - 1), b.gi("Seed"), idsock) if pick else None
    rot = b.s(dist, "Rotation", out=True) if align_to_normal else None
    yaw = b.math("MULTIPLY", b.math("RADIANS", b.rand_float(-1.0, 1.0, b.math("ADD", b.gi("Seed"), 11), idsock)), b.gi("Yaw Jitter"))
    tx = b.math("MULTIPLY", b.math("RADIANS", b.rand_float(-1.0, 1.0, b.math("ADD", b.gi("Seed"), 23), idsock)), b.gi("Tilt Jitter"))
    ty = b.math("MULTIPLY", b.math("RADIANS", b.rand_float(-1.0, 1.0, b.math("ADD", b.gi("Seed"), 37), idsock)), b.gi("Tilt Jitter"))
    jit = b.euler_rot(tx, ty, yaw)
    rot = b.rotate_rot(rot, jit) if rot is not None else jit
    sc = _tc_gn_jitter_scale(b, b.gi("Scale"), b.gi("Scale Jitter"), b.gi("Seed"), idsock)
    inst = b.instance_on(b.s(dist, "Points", out=True), src, rotation=rot, scale=sc, pick=pick, index=pick_index)
    out = b.join([b.gi("Geometry"), inst]) if keep_surface else inst
    return b.finish(surface_obj, out, group_name, {"sources": n_src})


def tc_gn_array_grid(host_obj, instance_obj, count=(3, 3, 1), spacing=(1.0, 1.0, 1.0),
                     group_name="TC_ArrayGrid", hide_source=True):
    """3D grid array via nested instancing (host geometry is replaced). Exposed: Count X/Y/Z, Spacing X/Y/Z."""
    b = _TcGN(group_name)
    for ax, c, sp in zip("XYZ", count, spacing):
        b.expose("Count " + ax, "NodeSocketInt", int(c), 1, 10000)
        b.expose("Spacing " + ax, "NodeSocketFloat", float(sp), 0.0, 10000.0)
    b.begin()
    src, pick, n_src = b.instance_source(instance_obj, group_name, hide_source)
    geo = src
    first = True
    for ax in "XYZ":
        line = b.n("GeometryNodeMeshLine", mode="OFFSET")
        b.put(b.s(line, "Count"), b.gi("Count " + ax))
        vec = b.xyz(*[(b.gi("Spacing " + ax) if a == ax else 0.0) for a in "XYZ"])
        b.put(b.s(line, "Offset"), vec)
        geo = b.instance_on(b.s(line, "Mesh", out=True), geo)
    return b.finish(host_obj, geo, group_name)


def tc_gn_array_radial(host_obj, instance_obj, count=8, radius=2.0, rotate_offset_deg=0.0,
                       face_tangent=True, group_name="TC_ArrayRadial", hide_source=True):
    """Instances on a circle (ring of N). Exposed: Count, Radius, Rotate Offset (deg)."""
    b = _TcGN(group_name)
    b.expose("Count", "NodeSocketInt", int(count), 1, 10000)
    b.expose("Radius", "NodeSocketFloat", float(radius), 0.0, 10000.0)
    b.expose("Rotate Offset", "NodeSocketFloat", float(rotate_offset_deg), -360.0, 360.0)
    b.begin()
    circ = b.n("GeometryNodeCurvePrimitiveCircle", mode="RADIUS")
    b.put(b.s(circ, "Resolution"), b.gi("Count"))
    b.put(b.s(circ, "Radius"), b.gi("Radius"))
    src, pick, n_src = b.instance_source(instance_obj, group_name, hide_source)
    rot = b.tangent_rotation("X") if face_tangent else None
    off = b.euler_rot(0.0, 0.0, b.math("RADIANS", b.gi("Rotate Offset")))
    rot = b.rotate_rot(rot, off) if rot is not None else off
    inst = b.instance_on(b.s(circ, "Curve", out=True), src, rotation=rot)
    return b.finish(host_obj, inst, group_name)


def tc_gn_wall_modular(path_curve, module_obj, rows=4, module_length=1.0, module_height=0.5,
                       stagger=True, group_name="TC_WallModular", hide_source=True):
    """Brick/block wall along a curve: rows of modules, staggered (running bond). Rows is build-time.
    Exposed: Module Length, Module Height."""
    b = _TcGN(group_name)
    b.expose("Module Length", "NodeSocketFloat", float(module_length), 0.01, 100.0)
    b.expose("Module Height", "NodeSocketFloat", float(module_height), 0.01, 100.0)
    b.begin()
    src, pick, n_src = b.instance_source(module_obj, group_name, hide_source)
    rot = b.tangent_rotation("X")
    layers = []
    for r in range(int(rows)):
        crv = b.gi("Geometry")
        if stagger and r % 2 == 1:
            trim = b.n("GeometryNodeTrimCurve", mode="LENGTH")
            b.put(b.s(trim, "Curve"), crv)
            b.put(b.s(trim, "Start"), b.math("MULTIPLY", b.gi("Module Length"), 0.5))
            crv = b.s(trim, "Curve", out=True)
        res = b.n("GeometryNodeResampleCurve")
        b.put(b.s(res, "Curve"), crv)
        b.menu(res, "Mode", "Length")
        b.put(b.s(res, "Length"), b.gi("Module Length"))
        inst = b.instance_on(b.s(res, "Curve", out=True), src, rotation=rot)
        z = b.math("MULTIPLY", b.gi("Module Height"), float(r))
        layers.append(b.translate_inst(inst, b.xyz(0.0, 0.0, z)))
    return b.finish(path_curve, b.join(layers), group_name, {"rows": int(rows)})


def tc_gn_wall_slab(host_obj, length=6.0, height=3.0, thickness=0.25, openings=2,
                    opening_width=1.2, opening_height=1.4, sill_height=0.9, group_name="TC_WallSlab"):
    """Solid wall (base at z=0, centered on X) with N evenly spaced rectangular openings (boolean).
    Exposed: Length, Height, Thickness, Openings, Opening Width, Opening Height, Sill Height."""
    b = _TcGN(group_name)
    b.expose("Length", "NodeSocketFloat", float(length), 0.1, 1000.0)
    b.expose("Height", "NodeSocketFloat", float(height), 0.1, 1000.0)
    b.expose("Thickness", "NodeSocketFloat", float(thickness), 0.01, 100.0)
    b.expose("Openings", "NodeSocketInt", int(openings), 0, 100)
    b.expose("Opening Width", "NodeSocketFloat", float(opening_width), 0.05, 100.0)
    b.expose("Opening Height", "NodeSocketFloat", float(opening_height), 0.05, 100.0)
    b.expose("Sill Height", "NodeSocketFloat", float(sill_height), 0.0, 100.0)
    b.begin()
    slab = b.cube(b.xyz(b.gi("Length"), b.gi("Thickness"), b.gi("Height")))
    slab = b.transform(slab, translation=b.xyz(0.0, 0.0, b.math("MULTIPLY", b.gi("Height"), 0.5)))
    n_open = b.math("MAXIMUM", b.gi("Openings"), 1.0)
    spacing = b.math("DIVIDE", b.gi("Length"), n_open)
    start_x = b.math("SUBTRACT", b.math("MULTIPLY", spacing, 0.5), b.math("MULTIPLY", b.gi("Length"), 0.5))
    start_z = b.math("ADD", b.gi("Sill Height"), b.math("MULTIPLY", b.gi("Opening Height"), 0.5))
    line = b.n("GeometryNodeMeshLine", mode="OFFSET")
    b.put(b.s(line, "Count"), b.gi("Openings"))
    b.put(b.s(line, "Start Location"), b.xyz(start_x, 0.0, start_z))
    b.put(b.s(line, "Offset"), b.xyz(spacing, 0.0, 0.0))
    cutter = b.cube(b.xyz(b.gi("Opening Width"), b.math("MULTIPLY", b.gi("Thickness"), 3.0), b.gi("Opening Height")))
    cuts = b.instance_on(b.s(line, "Mesh", out=True), cutter)
    real = b.n("GeometryNodeRealizeInstances")
    b.put(b.s(real, "Geometry"), cuts)
    boo = b.n("GeometryNodeMeshBoolean", operation="DIFFERENCE")
    b.put(b.s(boo, "Mesh 1"), slab)
    b.put(b.s(boo, "Mesh 2"), b.s(real, "Geometry", out=True))
    return b.finish(host_obj, b.s(boo, "Mesh", out=True), group_name)


def tc_gn_stairs(host_obj, steps=10, rise=0.18, run=0.28, width=1.0, group_name="TC_Stairs"):
    """Solid block stairs climbing +Y/+Z from origin. Exposed: Steps, Rise, Run, Width."""
    b = _TcGN(group_name)
    b.expose("Steps", "NodeSocketInt", int(steps), 1, 1000)
    b.expose("Rise", "NodeSocketFloat", float(rise), 0.01, 10.0)
    b.expose("Run", "NodeSocketFloat", float(run), 0.01, 10.0)
    b.expose("Width", "NodeSocketFloat", float(width), 0.05, 100.0)
    b.begin()
    half_rise = b.math("MULTIPLY", b.gi("Rise"), 0.5)
    line = b.n("GeometryNodeMeshLine", mode="OFFSET")
    b.put(b.s(line, "Count"), b.gi("Steps"))
    b.put(b.s(line, "Start Location"), b.xyz(0.0, b.math("MULTIPLY", b.gi("Run"), 0.5), half_rise))
    b.put(b.s(line, "Offset"), b.xyz(0.0, b.gi("Run"), half_rise))
    block = b.cube(b.xyz(b.gi("Width"), b.gi("Run"), b.gi("Rise")))
    idx = b.n("GeometryNodeInputIndex")
    zs = b.math("ADD", idx.outputs[0], 1.0)
    inst = b.instance_on(b.s(line, "Mesh", out=True), block, scale=b.xyz(1.0, 1.0, zs))
    return b.finish(host_obj, inst, group_name)


def tc_gn_fence(path_curve, post_obj=None, post_count=12, height=1.2, rails=2, rail_size=0.06,
                post_size=0.1, group_name="TC_Fence", hide_source=True):
    """Fence along a curve: posts (custom object or auto box) + N horizontal rails (curve-to-mesh).
    Exposed: Post Count, Height, Rail Size."""
    b = _TcGN(group_name)
    b.expose("Post Count", "NodeSocketInt", int(post_count), 2, 100000)
    b.expose("Height", "NodeSocketFloat", float(height), 0.1, 100.0)
    b.expose("Rail Size", "NodeSocketFloat", float(rail_size), 0.005, 5.0)
    b.begin()
    res = b.n("GeometryNodeResampleCurve")
    b.put(b.s(res, "Curve"), b.gi("Geometry"))
    b.menu(res, "Mode", "Count")
    b.put(b.s(res, "Count"), b.gi("Post Count"))
    if post_obj is not None:
        src, pick, n_src = b.instance_source(post_obj, group_name, hide_source)
    else:
        box = b.cube(b.xyz(float(post_size), float(post_size), b.gi("Height")))
        src = b.transform(box, translation=b.xyz(0.0, 0.0, b.math("MULTIPLY", b.gi("Height"), 0.5)))
    posts = b.instance_on(b.s(res, "Curve", out=True), src, rotation=b.tangent_rotation("X"))
    parts = [posts]
    quad = b.n("GeometryNodeCurvePrimitiveQuadrilateral", mode="RECTANGLE")
    b.put(b.s(quad, "Width"), b.gi("Rail Size"))
    b.put(b.s(quad, "Height"), b.gi("Rail Size"))
    for r in range(int(rails)):
        c2m = b.n("GeometryNodeCurveToMesh")
        b.put(b.s(c2m, "Curve"), b.gi("Geometry"))
        b.put(b.s(c2m, "Profile Curve"), b.s(quad, "Curve", out=True))
        frac = (r + 1.0) / (int(rails) + 1.0)
        parts.append(b.transform(b.s(c2m, "Mesh", out=True), translation=b.xyz(0.0, 0.0, b.math("MULTIPLY", b.gi("Height"), frac))))
    return b.finish(path_curve, b.join(parts), group_name, {"rails": int(rails)})


TC_GN_TEMPLATES = {
    "instance_along_curve": tc_gn_instance_along_curve,
    "scatter_on_surface": tc_gn_scatter_on_surface,
    "array_grid": tc_gn_array_grid,
    "array_radial": tc_gn_array_radial,
    "wall_modular": tc_gn_wall_modular,
    "wall_slab": tc_gn_wall_slab,
    "stairs": tc_gn_stairs,
    "fence": tc_gn_fence,
}


def tc_gn_list_templates():
    """List available GeoNodes templates with their signatures."""
    import inspect
    return {k: str(inspect.signature(v)) for k, v in TC_GN_TEMPLATES.items()}


def tc_gn_apply_template(name, *args, **kwargs):
    """Dispatch by template name; returns the template report."""
    if name not in TC_GN_TEMPLATES:
        raise KeyError("unknown template: " + str(name) + " available: " + str(sorted(TC_GN_TEMPLATES)))
    return TC_GN_TEMPLATES[name](*args, **kwargs)
`;
}
