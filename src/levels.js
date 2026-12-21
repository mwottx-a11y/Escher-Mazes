// Level list. Geometry lives in assets/, built by blender/build.py.
// ink is the hatching; axis gives each world axis its own cast;
// shade colours the shadows; sky is [zenith, horizon, nadir]. notes is the scale of its music.
export const LEVELS = [
  {
    file: 'belvedere', name: 'Belvedere', year: 'after the lithograph of 1958',
    quote: '“Are you really sure that a floor can’t also be a ceiling?”',
    tip: 'Striped stone is a bend: keep walking and the world turns with you. There is more than one way round.',
    ink: 0x4a2a52, shade: 0xc4b2ec, sunCol: 0xfff0b8, axis: [0xfff0e6, 0xffffff, 0xf2f6ff],
    sky: [0x58b7f0, 0xffe2b8, 0xffb59a], dens: 0.0048, water: 0x38b6c9, spark: 0xffb52e, root: 220, notes: [0, 2, 4, 7, 9],
    birds: [0xffffff, 0x2b2d42], balloons: [0xff4d6d, 0xffd23f, 0x3ec1d3],
  },
  {
    file: 'waterfall', name: 'Waterfall', year: 'after the lithograph of 1961',
    quote: '“Only those who attempt the absurd will achieve the impossible.”',
    tip: 'Follow the water round the inside of the ring, or climb the great column straight to its ceiling.',
    ink: 0x1d3f5e, shade: 0xa6d2e6, sunCol: 0xfff3c0, axis: [0xf2fff6, 0xffffff, 0xfff6ea],
    sky: [0x3fc1c9, 0xfdf5c9, 0xa8e6cf], dens: 0.0048, water: 0x1fa8d8, spark: 0xffa21f, root: 196, notes: [0, 2, 5, 7, 10],
    birds: [0xffffff, 0x1d3557], balloons: [0xff6f61, 0xf4c430, 0x6a4c93],
  },
  {
    file: 'another-world', name: 'Another World', year: 'after the wood engraving of 1947',
    quote: '“He who wonders discovers that this in itself is wonder.”',
    tip: 'Six courtyards, six directions of down. Every striped edge leads to the next, and you can cross them in any order.',
    ink: 0x2a1f66, shade: 0xb3a4f0, sunCol: 0xffd08a, axis: [0xffeef6, 0xffffff, 0xeef4ff],
    sky: [0x2a2a72, 0xff9e80, 0xffd27a], dens: 0.0048, water: 0x4ad6e0, spark: 0xffe066, root: 174.6, notes: [0, 3, 5, 7, 10], stars: true,
    birds: [0xfff3c4, 0x1a1a40], balloons: [0xff7a00, 0xe0218a, 0x22c1c3],
  },
];
