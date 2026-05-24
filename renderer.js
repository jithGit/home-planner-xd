/**
 * renderer.js
 * Modular 2D CAD BIM floor planner renderer using Konva.js.
 */

import { MathEngine } from './mathEngine.js';

export class CADRenderer {
  constructor(containerId, data, onChangeCallback, onSelectCallback) {
    this.containerId = containerId;
    this.data = data; // Reference to app state
    this.onChange = onChangeCallback; // Callback when data changes
    this.onSelect = onSelectCallback; // Callback when element selection changes

    this.selectedElement = null; // { type: 'joint'|'wall'|'fixture'|'room', id }
    this.gridSize = 25; // 25px = 25cm (so 100px = 1m)
    this.pixelScale = 100; // 100px = 1m

    // Current interaction state
    this.currentMode = 'select'; // select, draw_wall, add_door, add_window
    this.drawWallStartJoint = null; // Temp joint while drawing
    this.tempCoords = null; // Mouse hover coords for drawing previews

    this.initKonva();
    this.setupEvents();
    this.render();
  }

  initKonva() {
    const container = document.getElementById(this.containerId);
    const width = container.clientWidth;
    const height = container.clientHeight;

    // Create Konva Stage
    this.stage = new Konva.Stage({
      container: this.containerId,
      width: width,
      height: height,
      draggable: false // We will handle panning manually to avoid conflict with tool drawing
    });

    // Create layers
    this.gridLayer = new Konva.Layer();
    this.roomsLayer = new Konva.Layer();
    this.wallsLayer = new Konva.Layer();
    this.fixturesLayer = new Konva.Layer();
    this.interactionLayer = new Konva.Layer();

    // Add layers in stack order
    this.stage.add(this.gridLayer);
    this.stage.add(this.roomsLayer);
    this.stage.add(this.wallsLayer);
    this.stage.add(this.fixturesLayer);
    this.stage.add(this.interactionLayer);

    // Initial positioning: center the blueprint
    this.stage.x(width / 2 - 350);
    this.stage.y(height / 2 - 250);
    this.stage.scale({ x: 1, y: 1 });
  }

  // Set current editor mode
  setMode(mode) {
    this.currentMode = mode;
    this.selectedElement = null;
    this.drawWallStartJoint = null;
    this.tempCoords = null;

    if (mode === 'select') {
      this.stage.container().style.cursor = 'default';
    } else {
      this.stage.container().style.cursor = 'crosshair';
    }

    this.onSelect(null);
    this.render();
  }

  // Zoom standard function
  zoom(factor, pointerPos) {
    const scale = this.stage.scaleX();
    const newScale = Math.max(0.2, Math.min(5, scale * factor));

    if (!pointerPos) {
      pointerPos = { x: this.stage.width() / 2, y: this.stage.height() / 2 };
    }

    const mousePointTo = {
      x: (pointerPos.x - this.stage.x()) / scale,
      y: (pointerPos.y - this.stage.y()) / scale
    };

    this.stage.scale({ x: newScale, y: newScale });

    const newPos = {
      x: pointerPos.x - mousePointTo.x * newScale,
      y: pointerPos.y - mousePointTo.y * newScale
    };

    this.stage.position(newPos);
    this.render();
  }

  // Get stage coordinate from mouse event
  getStageCoords() {
    const pointer = this.stage.getPointerPosition();
    if (!pointer) return { x: 0, y: 0 };
    return {
      x: (pointer.x - this.stage.x()) / this.stage.scaleX(),
      y: (pointer.y - this.stage.y()) / this.stage.scaleY()
    };
  }

  setupEvents() {
    // Stage Pan (Middle mouse click & drag or Spacebar + drag)
    let isPanning = false;
    let startPanPos = { x: 0, y: 0 };

    this.stage.on('mousedown', (e) => {
      // Middle click, or left click with Space or in select mode on background
      const isMiddle = e.evt.button === 1;
      const isLeft = e.evt.button === 0;
      const isBg = e.target === this.stage;

      if (isMiddle || (isLeft && isBg && this.currentMode === 'select') || (isLeft && e.evt.shiftKey)) {
        isPanning = true;
        startPanPos = { x: e.evt.clientX, y: e.evt.clientY };
        this.stage.container().style.cursor = 'grabbing';
      }
    });

    this.stage.on('mousemove', (e) => {
      if (isPanning) {
        const dx = e.evt.clientX - startPanPos.x;
        const dy = e.evt.clientY - startPanPos.y;
        this.stage.x(this.stage.x() + dx);
        this.stage.y(this.stage.y() + dy);
        startPanPos = { x: e.evt.clientX, y: e.evt.clientY };
        this.render();
        return;
      }

      // Drawing previews and projection helpers
      const coords = this.getStageCoords();
      this.tempCoords = coords;

      if (this.currentMode === 'draw_wall' && this.drawWallStartJoint) {
        // Snaps
        let snapCoords = MathEngine.snapToGrid(coords, this.gridSize);
        if (e.evt.shiftKey) {
          const start = this.drawWallStartJoint;
          snapCoords = MathEngine.snapAngle(start, snapCoords, 90);
        }
        this.tempCoords = snapCoords;
        this.drawWallPreview();
      } else if (this.currentMode === 'add_door' || this.currentMode === 'add_window') {
        this.drawFixturePreview();
      }

      // Update footer status coords
      const metricX = (coords.x / this.pixelScale).toFixed(2);
      const metricY = (coords.y / this.pixelScale).toFixed(2);
      document.getElementById('status-coords').innerHTML = `
        <i class="fa-solid fa-crosshairs"></i> X: ${Math.round(coords.x)}px (${metricX}m) | Y: ${Math.round(coords.y)}px (${metricY}m)
      `;
    });

    window.addEventListener('mouseup', () => {
      if (isPanning) {
        isPanning = false;
        this.stage.container().style.cursor = this.currentMode === 'select' ? 'default' : 'crosshair';
      }
    });

    // Zooming
    this.stage.on('wheel', (e) => {
      e.evt.preventDefault();
      const zoomFactor = e.evt.deltaY < 0 ? 1.1 : 0.9;
      this.zoom(zoomFactor, this.stage.getPointerPosition());
    });

    // Left click handling for drawing and adding elements
    this.stage.on('click', (e) => {
      if (isPanning) return;

      const coords = this.getStageCoords();
      const snapped = MathEngine.snapToGrid(coords, this.gridSize);

      // 1. Draw Wall Mode
      if (this.currentMode === 'draw_wall') {
        let targetJointCoords = snapped;
        if (e.evt.shiftKey && this.drawWallStartJoint) {
          targetJointCoords = MathEngine.snapAngle(this.drawWallStartJoint, targetJointCoords, 90);
        }

        // Check if there is an existing joint near
        let clickedJoint = this.findJointAt(targetJointCoords, 15);
        if (!clickedJoint) {
          // Create joint
          const newJointId = 'j' + (Date.now() + Math.floor(Math.random() * 1000));
          clickedJoint = { id: newJointId, x: targetJointCoords.x, y: targetJointCoords.y };
          this.data.joints.push(clickedJoint);
        }

        if (this.drawWallStartJoint) {
          // Prevent self-connection
          if (clickedJoint.id !== this.drawWallStartJoint.id) {
            // Check if wall already exists
            const wallExists = this.data.walls.some(
              w => (w.jointStart === this.drawWallStartJoint.id && w.jointEnd === clickedJoint.id) ||
                   (w.jointStart === clickedJoint.id && w.jointEnd === this.drawWallStartJoint.id)
            );

            if (!wallExists) {
              const newWallId = 'w' + (Date.now() + Math.floor(Math.random() * 1000));
              this.data.walls.push({
                id: newWallId,
                jointStart: this.drawWallStartJoint.id,
                jointEnd: clickedJoint.id,
                thickness: 15
              });
            }

            // Chain joints
            this.drawWallStartJoint = clickedJoint;
          }
        } else {
          // Start joint set
          this.drawWallStartJoint = clickedJoint;
        }

        this.onChange();
        this.render();
      }

      // 2. Add Fixture (Door/Window) Mode
      else if (this.currentMode === 'add_door' || this.currentMode === 'add_window') {
        const wallProj = this.findClosestWallProjection(coords, 25);
        if (wallProj) {
          const type = this.currentMode === 'add_door' ? 'door' : 'window';
          const newFixture = {
            id: 'f' + (Date.now() + Math.floor(Math.random() * 1000)),
            wallId: wallProj.wall.id,
            type: type,
            position: wallProj.t,
            width: type === 'door' ? 80 : 90
          };
          this.data.fixtures.push(newFixture);
          this.setMode('select');
          this.onChange();
          this.render();
        }
      }

      // 3. Select Mode Background Click to De-select
      else if (this.currentMode === 'select') {
        if (e.target === this.stage) {
          this.selectedElement = null;
          this.onSelect(null);
          this.render();
        }
      }
    });

    // Escape key terminates wall drawing
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.currentMode === 'draw_wall' && this.drawWallStartJoint) {
          this.drawWallStartJoint = null;
          this.tempCoords = null;
          this.render();
        } else {
          this.setMode('select');
        }
      }
    });

    // Window resize handler
    window.addEventListener('resize', () => {
      const container = document.getElementById(this.containerId);
      if (!container) return;
      this.stage.width(container.clientWidth);
      this.stage.height(container.clientHeight);
      this.render();
    });
  }

  // Render everything
  render() {
    this.gridLayer.destroyChildren();
    this.roomsLayer.destroyChildren();
    this.wallsLayer.destroyChildren();
    this.fixturesLayer.destroyChildren();
    this.interactionLayer.destroyChildren();

    // Map joints by ID for easy lookup
    const jointsMap = {};
    this.data.joints.forEach(j => { jointsMap[j.id] = j; });

    this.drawGrid();
    this.drawRooms(jointsMap);
    this.drawWalls(jointsMap);
    this.drawFixtures(jointsMap);
    this.drawInteractionOverlay(jointsMap);

    this.gridLayer.draw();
    this.roomsLayer.draw();
    this.wallsLayer.draw();
    this.fixturesLayer.draw();
    this.interactionLayer.draw();
  }

  // Infinite Grid Drawing
  drawGrid() {
    const scale = this.stage.scaleX();
    const stageX = this.stage.x();
    const stageY = this.stage.y();

    const width = this.stage.width();
    const height = this.stage.height();

    // Bounds of visible canvas in stage coordinates
    const startX = -stageX / scale;
    const endX = (width - stageX) / scale;
    const startY = -stageY / scale;
    const endY = (height - stageY) / scale;

    const gridSpacing = this.gridSize; // 25px minor
    const majorGridSpacing = gridSpacing * 4; // 100px = 1m major

    const roundedStartX = Math.floor(startX / gridSpacing) * gridSpacing;
    const roundedEndX = Math.ceil(endX / gridSpacing) * gridSpacing;
    const roundedStartY = Math.floor(startY / gridSpacing) * gridSpacing;
    const roundedEndY = Math.ceil(endY / gridSpacing) * gridSpacing;

    // Draw grid lines
    for (let x = roundedStartX; x <= roundedEndX; x += gridSpacing) {
      const isMajor = Math.round(x) % Math.round(majorGridSpacing) === 0;
      this.gridLayer.add(new Konva.Line({
        points: [x, startY, x, endY],
        stroke: isMajor ? 'rgba(255, 255, 255, 0.12)' : 'rgba(255, 255, 255, 0.04)',
        strokeWidth: isMajor ? 1.5 : 1,
        listening: false
      }));
    }

    for (let y = roundedStartY; y <= roundedEndY; y += gridSpacing) {
      const isMajor = Math.round(y) % Math.round(majorGridSpacing) === 0;
      this.gridLayer.add(new Konva.Line({
        points: [startX, y, endX, y],
        stroke: isMajor ? 'rgba(255, 255, 255, 0.12)' : 'rgba(255, 255, 255, 0.04)',
        strokeWidth: isMajor ? 1.5 : 1,
        listening: false
      }));
    }

    // Centered axis origin lights
    this.gridLayer.add(new Konva.Line({
      points: [0, startY, 0, endY],
      stroke: 'rgba(0, 242, 254, 0.25)',
      strokeWidth: 1.5,
      listening: false
    }));

    this.gridLayer.add(new Konva.Line({
      points: [startX, 0, endX, 0],
      stroke: 'rgba(0, 242, 254, 0.25)',
      strokeWidth: 1.5,
      listening: false
    }));
  }

  // Draw Room fills and area labels
  drawRooms(jointsMap) {
    this.data.rooms.forEach((room) => {
      const points = [];
      let valid = true;

      room.joints.forEach((jid) => {
        const j = jointsMap[jid];
        if (j) {
          points.push({ x: j.x, y: j.y });
        } else {
          valid = false;
        }
      });

      if (!valid || points.length < 3) return;

      const flatPoints = [];
      points.forEach(p => { flatPoints.push(p.x, p.y); });

      // Room polygon shape
      const isSelected = this.selectedElement && this.selectedElement.type === 'room' && this.selectedElement.id === room.id;
      const roomPoly = new Konva.Line({
        points: flatPoints,
        fill: room.color || 'hsla(210, 100%, 65%, 0.1)',
        stroke: isSelected ? 'var(--accent)' : 'transparent',
        strokeWidth: isSelected ? 2 : 0,
        dash: isSelected ? [8, 4] : null,
        closed: true
      });

      // Selection click on Room zone
      roomPoly.on('click', (e) => {
        if (this.currentMode !== 'select') return;
        e.cancelBubble = true;
        this.selectedElement = { type: 'room', id: room.id };
        this.onSelect(this.selectedElement);
        this.render();
      });

      roomPoly.on('mouseover', () => {
        if (this.currentMode === 'select') {
          roomPoly.fill(room.color ? room.color.replace('0.15', '0.22') : 'hsla(210, 100%, 65%, 0.22)');
          this.roomsLayer.batchDraw();
        }
      });

      roomPoly.on('mouseout', () => {
        roomPoly.fill(room.color || 'hsla(210, 100%, 65%, 0.15)');
        this.roomsLayer.batchDraw();
      });

      this.roomsLayer.add(roomPoly);

      // Centroid label
      const centroid = MathEngine.findCentroid(points);
      const area = MathEngine.calculatePolygonArea(points, this.pixelScale);

      // Group container for label cards
      const labelGroup = new Konva.Group({
        x: centroid.x,
        y: centroid.y,
        listening: false
      });

      // Glassmorphic label rectangle
      const textLabel = `${room.name || 'Unlabeled Room'}\n${area.toFixed(2)} m²`;
      const tempText = new Konva.Text({
        text: textLabel,
        fontFamily: 'var(--font-sans)',
        fontSize: 12,
        align: 'center',
        padding: 8
      });

      const width = tempText.width();
      const height = tempText.height();

      const bgRect = new Konva.Rect({
        x: -width / 2,
        y: -height / 2,
        width: width,
        height: height,
        fill: 'rgba(11, 12, 16, 0.85)',
        stroke: isSelected ? 'var(--accent)' : 'rgba(255, 255, 255, 0.12)',
        strokeWidth: 1,
        cornerRadius: 6,
        shadowColor: 'black',
        shadowBlur: 10,
        shadowOpacity: 0.3,
        shadowOffset: { x: 0, y: 3 }
      });

      const mainText = new Konva.Text({
        x: -width / 2,
        y: -height / 2,
        text: textLabel,
        fontFamily: 'var(--font-sans)',
        fontSize: 12,
        fontWeight: '600',
        fill: 'var(--text-main)',
        align: 'center',
        verticalAlign: 'middle',
        width: width,
        height: height,
        padding: 8
      });

      labelGroup.add(bgRect);
      labelGroup.add(mainText);
      this.roomsLayer.add(labelGroup);
    });
  }

  // Draw structured CAD double-walls
  drawWalls(jointsMap) {
    this.data.walls.forEach((wall) => {
      const geom = MathEngine.getWallGeometry(wall, jointsMap);
      if (!geom) return;

      const { start, end, thickness, nx, ny, length } = geom;
      const tHalf = (wall.thickness || 15) / 2;

      // Parallel CAD Wall contour polygon coordinates
      const wPolygon = [
        start.x + nx * tHalf, start.y + ny * tHalf,
        end.x + nx * tHalf, end.y + ny * tHalf,
        end.x - nx * tHalf, end.y - ny * tHalf,
        start.x - nx * tHalf, start.y - ny * tHalf
      ];

      const isSelected = this.selectedElement && this.selectedElement.type === 'wall' && this.selectedElement.id === wall.id;

      const wallShape = new Konva.Line({
        points: wPolygon,
        fill: 'rgba(22, 26, 38, 0.95)',
        stroke: isSelected ? 'var(--accent)' : 'rgba(255, 255, 255, 0.25)',
        strokeWidth: isSelected ? 2.2 : 1.2,
        closed: true,
        shadowColor: isSelected ? 'var(--accent)' : 'black',
        shadowBlur: isSelected ? 12 : 0,
        shadowOpacity: isSelected ? 0.6 : 0
      });

      // Events for selecting walls
      wallShape.on('click', (e) => {
        if (this.currentMode !== 'select') return;
        e.cancelBubble = true;
        this.selectedElement = { type: 'wall', id: wall.id };
        this.onSelect(this.selectedElement);
        this.render();
      });

      wallShape.on('mouseover', () => {
        if (this.currentMode === 'select') {
          this.stage.container().style.cursor = 'pointer';
          wallShape.stroke('rgba(0, 242, 254, 0.8)');
          this.wallsLayer.batchDraw();
        }
      });

      wallShape.on('mouseout', () => {
        if (this.currentMode === 'select') {
          this.stage.container().style.cursor = 'default';
          wallShape.stroke(isSelected ? 'var(--accent)' : 'rgba(255, 255, 255, 0.25)');
          this.wallsLayer.batchDraw();
        }
      });

      this.wallsLayer.add(wallShape);

      // Dimension labels parallel to the wall
      this.drawWallDimension(geom, wall.thickness || 15);
    });
  }

  // Draw standard dimensions on walls
  drawWallDimension(geom, thickness) {
    const { start, end, dx, dy, length, angleDeg, nx, ny } = geom;
    if (length < 35) return; // Hide too short dimension lines

    const offsetDistance = thickness + 18; // Offset dimension slightly outwards
    const mx = (start.x + end.x) / 2 + nx * offsetDistance;
    const my = (start.y + end.y) / 2 + ny * offsetDistance;

    const dimLabel = `${(length / this.pixelScale).toFixed(2)}m`;

    const dimGroup = new Konva.Group({
      listening: false
    });

    // Parallel dimension line
    dimGroup.add(new Konva.Line({
      points: [
        start.x + nx * offsetDistance, start.y + ny * offsetDistance,
        end.x + nx * offsetDistance, end.y + ny * offsetDistance
      ],
      stroke: 'var(--text-dark)',
      strokeWidth: 1,
      dash: [4, 4]
    }));

    // Start-end short perpendicular ticks
    const tickLen = 6;
    dimGroup.add(new Konva.Line({
      points: [
        start.x + nx * (offsetDistance - tickLen), start.y + ny * (offsetDistance - tickLen),
        start.x + nx * (offsetDistance + tickLen), start.y + ny * (offsetDistance + tickLen)
      ],
      stroke: 'var(--text-dark)',
      strokeWidth: 1
    }));

    dimGroup.add(new Konva.Line({
      points: [
        end.x + nx * (offsetDistance - tickLen), end.y + ny * (offsetDistance - tickLen),
        end.x + nx * (offsetDistance + tickLen), end.y + ny * (offsetDistance + tickLen)
      ],
      stroke: 'var(--text-dark)',
      strokeWidth: 1
    }));

    // Floating text in middle of segment
    const text = new Konva.Text({
      x: mx,
      y: my,
      text: dimLabel,
      fontFamily: 'var(--font-sans)',
      fontSize: 10,
      fontWeight: '600',
      fill: 'var(--text-muted)',
      align: 'center',
      verticalAlign: 'middle',
      offsetX: 15,
      offsetY: 6
    });

    dimGroup.add(text);
    this.wallsLayer.add(dimGroup);
  }

  // Draw Fixtures: Swing Doors and Frame Windows
  drawFixtures(jointsMap) {
    this.data.fixtures.forEach((fix) => {
      const wall = this.data.walls.find(w => w.id === fix.wallId);
      if (!wall) return;

      const geom = MathEngine.getWallGeometry(wall, jointsMap);
      if (!geom) return;

      const { start, end, dx, dy, length, angleDeg, nx, ny } = geom;
      const t = fix.position;
      const w = fix.width || 80;

      // Absolute center along wall line
      const cx = start.x + t * dx;
      const cy = start.y + t * dy;

      // Normal and tangent normalized unit vectors
      const tx = dx / length;
      const ty = dy / length;

      const isSelected = this.selectedElement && this.selectedElement.type === 'fixture' && this.selectedElement.id === fix.id;
      const fixGroup = new Konva.Group({
        x: cx,
        y: cy,
        rotation: angleDeg
      });

      // 1. Draw Door (swing arc and leaf)
      if (fix.type === 'door') {
        const hingeX = -w / 2;
        const hingeY = 0;

        // Closed frame slot in wall
        fixGroup.add(new Konva.Line({
          points: [-w/2, 0, w/2, 0],
          stroke: 'rgba(239, 68, 68, 0.2)',
          strokeWidth: wall.thickness + 2
        }));

        // Leaf panel open at 90 deg (swung upward/leftward based on normal)
        // Since stage rotation accounts for wall angle, we just draw perpendicular in group coordinate space
        fixGroup.add(new Konva.Line({
          points: [hingeX, hingeY, hingeX, hingeY - w],
          stroke: isSelected ? 'var(--accent)' : 'rgba(239, 68, 68, 0.85)',
          strokeWidth: 3,
          shadowColor: isSelected ? 'var(--accent)' : 'rgba(239, 68, 68, 0.4)',
          shadowBlur: isSelected ? 10 : 0
        }));

        // Trajectory swing dotted arc
        const swingArc = new Konva.Arc({
          x: hingeX,
          y: hingeY,
          innerRadius: 0,
          outerRadius: w,
          angle: 90,
          rotation: -90,
          stroke: isSelected ? 'var(--accent)' : 'rgba(239, 68, 68, 0.4)',
          strokeWidth: 1,
          dash: [3, 3]
        });
        fixGroup.add(swingArc);
      }

      // 2. Draw Window (double frame and blue panes)
      else if (fix.type === 'window') {
        const tHalf = wall.thickness / 2;

        // Dynamic glass box
        const winRect = new Konva.Rect({
          x: -w / 2,
          y: -tHalf - 2,
          width: w,
          height: wall.thickness + 4,
          fill: 'rgba(0, 242, 254, 0.15)',
          stroke: isSelected ? 'var(--accent)' : '#00f2fe',
          strokeWidth: isSelected ? 1.8 : 1,
          shadowColor: isSelected ? 'var(--accent)' : '#00f2fe',
          shadowBlur: isSelected ? 8 : 0
        });

        // Parallel interior panes
        const paneLine1 = new Konva.Line({
          points: [-w / 2, -2, w / 2, -2],
          stroke: 'rgba(0, 242, 254, 0.6)',
          strokeWidth: 1
        });
        const paneLine2 = new Konva.Line({
          points: [-w / 2, 2, w / 2, 2],
          stroke: 'rgba(0, 242, 254, 0.6)',
          strokeWidth: 1
        });

        fixGroup.add(winRect);
        fixGroup.add(paneLine1);
        fixGroup.add(paneLine2);
      }

      // Selection hit box (larger rect for easy clicking)
      const hitBox = new Konva.Rect({
        x: -w / 2,
        y: -wall.thickness * 1.5,
        width: w,
        height: wall.thickness * 3,
        fill: 'transparent'
      });

      hitBox.on('click', (e) => {
        if (this.currentMode !== 'select') return;
        e.cancelBubble = true;
        this.selectedElement = { type: 'fixture', id: fix.id };
        this.onSelect(this.selectedElement);
        this.render();
      });

      hitBox.on('mouseover', () => {
        if (this.currentMode === 'select') {
          this.stage.container().style.cursor = 'pointer';
        }
      });

      hitBox.on('mouseout', () => {
        if (this.currentMode === 'select') {
          this.stage.container().style.cursor = 'default';
        }
      });

      fixGroup.add(hitBox);
      this.fixturesLayer.add(fixGroup);
    });
  }

  // Draw Interactive Draggable Nodes and Selection Outlines
  drawInteractionOverlay(jointsMap) {
    const isSelectMode = this.currentMode === 'select';

    this.data.joints.forEach((joint) => {
      const isSelected = this.selectedElement && this.selectedElement.type === 'joint' && this.selectedElement.id === joint.id;

      // Create handle node
      const handle = new Konva.Circle({
        x: joint.x,
        y: joint.y,
        radius: isSelected ? 8 : 6,
        fill: isSelected ? 'var(--accent)' : 'rgba(18, 20, 28, 0.95)',
        stroke: isSelected ? '#ffffff' : 'var(--text-muted)',
        strokeWidth: isSelected ? 2 : 1.5,
        draggable: isSelectMode,
        shadowColor: 'black',
        shadowBlur: 4,
        shadowOpacity: 0.3
      });

      // Events for dragging joints
      handle.on('dragmove', (e) => {
        let pos = handle.position();
        // Snaps
        let snapPos = MathEngine.snapToGrid(pos, this.gridSize);

        joint.x = snapPos.x;
        joint.y = snapPos.y;

        // Clamp positions to snap visual anchor directly
        handle.position(snapPos);

        // Instantly recalculate dependent walls, fixtures and rooms in background
        this.onChange();
        this.render();
      });

      handle.on('dragend', () => {
        this.onChange();
        this.render();
      });

      handle.on('click', (e) => {
        if (!isSelectMode) return;
        e.cancelBubble = true;
        this.selectedElement = { type: 'joint', id: joint.id };
        this.onSelect(this.selectedElement);
        this.render();
      });

      handle.on('mouseover', () => {
        if (isSelectMode) {
          this.stage.container().style.cursor = 'move';
          handle.radius(8);
          handle.stroke('var(--accent)');
          this.interactionLayer.batchDraw();
        } else if (this.currentMode === 'draw_wall') {
          this.stage.container().style.cursor = 'pointer';
        }
      });

      handle.on('mouseout', () => {
        if (isSelectMode) {
          this.stage.container().style.cursor = 'default';
          handle.radius(isSelected ? 8 : 6);
          handle.stroke(isSelected ? '#ffffff' : 'var(--text-muted)');
          this.interactionLayer.batchDraw();
        } else if (this.currentMode === 'draw_wall') {
          this.stage.container().style.cursor = 'crosshair';
        }
      });

      this.interactionLayer.add(handle);
    });
  }

  // Draw temporary feedback line while creating walls
  drawWallPreview() {
    if (this.currentMode !== 'draw_wall' || !this.drawWallStartJoint || !this.tempCoords) return;

    // Remove old draw preview lines
    const prevLine = this.interactionLayer.findOne('#temp_wall_line');
    if (prevLine) prevLine.destroy();
    const prevLabel = this.interactionLayer.findOne('#temp_wall_label');
    if (prevLabel) prevLabel.destroy();

    const start = this.drawWallStartJoint;
    const end = this.tempCoords;

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);

    // Dynamic color preview
    this.interactionLayer.add(new Konva.Line({
      id: 'temp_wall_line',
      points: [start.x, start.y, end.x, end.y],
      stroke: 'var(--accent)',
      strokeWidth: 2,
      dash: [6, 4]
    }));

    // Floating preview tooltip dimension
    const metricLength = (length / this.pixelScale).toFixed(2);
    this.interactionLayer.add(new Konva.Text({
      id: 'temp_wall_label',
      x: (start.x + end.x) / 2 + 10,
      y: (start.y + end.y) / 2 - 10,
      text: `${metricLength}m (Hold Shift for Ortho)`,
      fontFamily: 'var(--font-sans)',
      fontSize: 11,
      fontWeight: '600',
      fill: 'var(--accent)',
      backgroundColor: 'rgba(0,0,0,0.6)',
      padding: 4
    }));

    this.interactionLayer.batchDraw();
  }

  // Draw temporary feedback overlay when placing door/windows on walls
  drawFixturePreview() {
    if ((this.currentMode !== 'add_door' && this.currentMode !== 'add_window') || !this.tempCoords) return;

    // Cleanup old preview
    const prev = this.interactionLayer.findOne('#temp_fix_prev');
    if (prev) prev.destroy();

    const wallProj = this.findClosestWallProjection(this.tempCoords, 25);
    if (!wallProj) {
      this.interactionLayer.batchDraw();
      return;
    }

    const { wall, point, t } = wallProj;
    const isDoor = this.currentMode === 'add_door';

    // Highlight wall under focus
    this.interactionLayer.add(new Konva.Circle({
      id: 'temp_fix_prev',
      x: point.x,
      y: point.y,
      radius: 8,
      fill: isDoor ? 'rgba(239, 68, 68, 0.7)' : 'rgba(0, 242, 254, 0.7)',
      stroke: '#ffffff',
      strokeWidth: 1.5,
      listening: false
    }));

    this.interactionLayer.batchDraw();
  }

  // Helpers to scan BIM layout structure

  // Find joint within pixel radius
  findJointAt(point, radius = 10) {
    return this.data.joints.find(j => Math.hypot(j.x - point.x, j.y - point.y) <= radius);
  }

  // Projects cursor onto closest wall segment within pixel distance threshold
  findClosestWallProjection(cursor, maxDistance = 25) {
    let closestProj = null;
    let minDistance = maxDistance;

    const jointsMap = {};
    this.data.joints.forEach(j => { jointsMap[j.id] = j; });

    this.data.walls.forEach((wall) => {
      const start = jointsMap[wall.jointStart];
      const end = jointsMap[wall.jointEnd];

      if (!start || !end) return;

      const proj = MathEngine.projectPointToSegment(cursor, start, end);
      const dist = Math.hypot(cursor.x - proj.point.x, cursor.y - proj.point.y);

      if (dist < minDistance) {
        minDistance = dist;
        closestProj = {
          wall: wall,
          point: proj.point,
          t: proj.t
        };
      }
    });

    return closestProj;
  }
}
