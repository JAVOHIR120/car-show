// The Port track's centre line: control points (metres; +X east, +Z south) with the road width
// at each. Driven in this order. The sea is to the south of the long straight.
// the quay's edge (the sea beyond it) and the water's level below the quay
export const QUAY_Z = 330;
export const WATER_Y = -1.8;

export default {
  shoulder: 2.4,
  points: [
    // the quay straight, eastward, under the cranes
    { x: -430, z: 300, w: 18 },
    { x: -200, z: 300, w: 18 },
    { x: 40, z: 300, w: 18 },
    { x: 200, z: 300, w: 17 },
    // turn 1: a fast left onto the yard road, north
    { x: 282, z: 286, w: 16 },
    { x: 326, z: 240, w: 15 },
    { x: 338, z: 180, w: 15 },
    // the container canyon: a quick right-left
    { x: 334, z: 128, w: 14 },
    { x: 352, z: 84, w: 14 },
    { x: 350, z: 36, w: 14 },
    { x: 338, z: -20, w: 15 },
    // the warehouse hairpin, left, round to the south
    { x: 326, z: -78, w: 16 },
    { x: 296, z: -118, w: 17 },
    { x: 252, z: -122, w: 17 },
    { x: 222, z: -86, w: 16 },
    { x: 222, z: -20, w: 15 },
    // the rail sweepers: right onto the long westward run between the sheds
    { x: 226, z: 48, w: 15 },
    { x: 196, z: 102, w: 15 },
    { x: 130, z: 128, w: 16 },
    { x: 40, z: 126, w: 16 },
    { x: -60, z: 110, w: 16 },
    { x: -160, z: 128, w: 16 },
    { x: -260, z: 118, w: 16 },
    // the tank farm: a long left round the tanks, back onto the quay
    { x: -360, z: 96, w: 16 },
    { x: -448, z: 120, w: 17 },
    { x: -500, z: 186, w: 17 },
    { x: -505, z: 256, w: 18 },
    { x: -476, z: 292, w: 18 },
  ],
};
