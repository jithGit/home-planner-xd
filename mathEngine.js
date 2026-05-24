/**
 * mathEngine.js
 * Core geometry and physics calculations for the HomePlanner CAD system.
 */

export const MathEngine = {
    // Snaps a coordinate to the nearest grid intersection
    snapToGrid: (pos, gridSize) => {
        return {
            x: Math.round(pos.x / gridSize) * gridSize,
            y: Math.round(pos.y / gridSize) * gridSize
        };
    },

    // Forces lines to snap to specific angles (e.g., 90 degrees for straight walls)
    snapAngle: (start, end, snapDeg) => {
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const angle = Math.atan2(dy, dx);
        const snapRad = snapDeg * (Math.PI / 180);
        const snappedAngle = Math.round(angle / snapRad) * snapRad;
        const dist = Math.hypot(dx, dy);

        return {
            x: start.x + Math.cos(snappedAngle) * dist,
            y: start.y + Math.sin(snappedAngle) * dist
        };
    },

    // Calculates the length, angle, and normal vectors for double-line walls
    getWallGeometry: (wall, jointsMap) => {
        const start = jointsMap[wall.jointStart];
        const end = jointsMap[wall.jointEnd];
        if (!start || !end) return null;

        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const length = Math.hypot(dx, dy);

        if (length === 0) return null;

        return {
            start, end, dx, dy, length,
            angleDeg: Math.atan2(dy, dx) * (180 / Math.PI),
            nx: -dy / length, // Normal X (for thickness offset)
            ny: dx / length   // Normal Y (for thickness offset)
        };
    },

    // Finds the center of a room to place the text label
    findCentroid: (points) => {
        let x = 0, y = 0;
        points.forEach(p => { x += p.x; y += p.y; });
        return { x: x / points.length, y: y / points.length };
    },

    // Uses the Shoelace Formula to calculate exact polygon area in square meters
    calculatePolygonArea: (points, pixelScale) => {
        let area = 0;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            area += (points[j].x + points[i].x) * (points[j].y - points[i].y);
        }
        const pixelArea = Math.abs(area / 2);
        return pixelArea / (pixelScale * pixelScale);
    },

    // Snaps a mouse click onto an existing wall line (used for placing doors/windows)
    projectPointToSegment: (point, start, end) => {
        const l2 = Math.pow(start.x - end.x, 2) + Math.pow(start.y - end.y, 2);
        if (l2 === 0) return { point: start, t: 0 };

        let t = ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) / l2;
        t = Math.max(0, Math.min(1, t)); // Clamp between 0 and 1

        return {
            point: { x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y) },
            t: t // The percentage position along the wall (e.g., 0.5 is the exact middle)
        };
    }
};  