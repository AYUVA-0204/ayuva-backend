import { HttpStatus } from '@nestjs/common';
import mongoose, { Schema, Types } from 'mongoose';
import { dataLayerError } from './all-exceptions.filter';

describe('dataLayerError', () => {
  const Thing = mongoose.model(
    'FilterSpecThing',
    new Schema({ title: { type: String, required: true }, ownerId: Types.ObjectId }),
  );

  it('answers a malformed id in the URL with 404, not 500', async () => {
    const err = await Thing.findById('not-an-id').catch((e: unknown) => e);
    expect(dataLayerError(err)).toEqual({ status: HttpStatus.NOT_FOUND, message: 'Not found' });
  });

  it('answers a malformed id in another field with 400 naming the field', () => {
    const err = new mongoose.Error.CastError('ObjectId', 'x', 'ownerId');
    expect(dataLayerError(err)).toEqual({ status: HttpStatus.BAD_REQUEST, message: 'Invalid ownerId' });
  });

  it('lists the missing required fields with 400', () => {
    const err = new Thing({}).validateSync();
    expect(dataLayerError(err)).toEqual({
      status: HttpStatus.BAD_REQUEST,
      message: ['Path `title` is required.'],
    });
  });

  it('answers new Types.ObjectId("bad") with 400', () => {
    let err: unknown;
    try {
      new Types.ObjectId('bad');
    } catch (e) {
      err = e;
    }
    expect(dataLayerError(err)).toEqual({ status: HttpStatus.BAD_REQUEST, message: 'Invalid id' });
  });

  it('answers a duplicate key with 409 naming the field but not the value', () => {
    const err = Object.assign(new Error('E11000 dup key: { email: "a@b.c" }'), {
      code: 11000,
      keyValue: { email: 'a@b.c' },
    });
    expect(dataLayerError(err)).toEqual({
      status: HttpStatus.CONFLICT,
      message: 'A record with this email already exists',
    });
  });

  it('leaves real server errors alone', () => {
    expect(dataLayerError(new TypeError('x is undefined'))).toBeNull();
  });
});
