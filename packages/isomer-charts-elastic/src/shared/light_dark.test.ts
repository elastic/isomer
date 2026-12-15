/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { mergeLightDark } from './light_dark';

describe('mergeLightDark', () => {
  it('turns a differing presentation attribute into a style declaration after the literal', () => {
    expect(
      mergeLightDark(
        '<path d="M0,0" stroke="rgb(1,2,3)"></path>',
        '<path d="M0,0" stroke="rgb(4,5,6)"></path>'
      )
    ).toBe(
      '<path d="M0,0" stroke="rgb(1,2,3)" style="stroke:light-dark(rgb(1,2,3),rgb(4,5,6))"></path>'
    );
  });

  it('appends to an existing style attribute', () => {
    expect(
      mergeLightDark(
        '<text style="font:10px a" fill="#516381">x</text>',
        '<text style="font:10px a" fill="#8E9FBC">x</text>'
      )
    ).toBe(
      '<text style="font:10px a;fill:light-dark(#516381,#8E9FBC)" fill="#516381">x</text>'
    );
  });

  it('keeps the literal beside a differing color inside a style', () => {
    expect(
      mergeLightDark(
        '<div style="background-color:#FFFFFF">',
        '<div style="background-color:#111C2C">'
      )
    ).toBe(
      '<div style="background-color:#FFFFFF;background-color:light-dark(#FFFFFF,#111C2C)">'
    );
  });

  it('pairs each declaration with its own dark color', () => {
    expect(
      mergeLightDark(
        '<i style="background-color:#111111;color:#222222">',
        '<i style="background-color:#AAAAAA;color:#BBBBBB">'
      )
    ).toBe(
      '<i style="background-color:#111111;background-color:light-dark(#111111,#AAAAAA);color:#222222;color:light-dark(#222222,#BBBBBB)">'
    );
  });

  it('falls back when a style holds a color that follows no property colon', () => {
    const light = '<i style="border:1px solid #111111;color:#222222">';
    expect(
      mergeLightDark(
        light,
        '<i style="border:1px solid #AAAAAA;color:#BBBBBB">'
      )
    ).toBe(light);
  });

  it('falls back when an attribute holds more than one color', () => {
    const light = '<i filter="a #111111 b #222222">';
    expect(mergeLightDark(light, '<i filter="a #AAAAAA b #BBBBBB">')).toBe(
      light
    );
  });

  it('leaves a color both schemes share as it is', () => {
    const markup = '<rect fill="rgb(0,189,160)"></rect>';
    expect(mergeLightDark(markup, markup)).toBe(markup);
  });

  it('falls back to the light markup when anything but color differs', () => {
    const light = '<g><path stroke="#E3E8F2"></path></g>';
    expect(
      mergeLightDark(
        light,
        '<g><path stroke="#2B394F"></path><path></path></g>'
      )
    ).toBe(light);
    expect(mergeLightDark(light, '<g><rect stroke="#2B394F"></rect></g>')).toBe(
      light
    );
    expect(mergeLightDark('<i>a</i>', '<i>b</i>')).toBe('<i>a</i>');
  });
});
