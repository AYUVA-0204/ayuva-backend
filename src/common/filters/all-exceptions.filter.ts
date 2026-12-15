import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Error as MongooseError } from 'mongoose';

/**
 * Bad input that only the database layer caught (a malformed id in the URL, a
 * missing required field, a duplicate): the caller's mistake, so a 4xx with the
 * reason instead of "Internal server error".
 */
export function dataLayerError(
  exception: unknown,
): { status: number; message: string | string[] } | null {
  if (exception instanceof MongooseError.CastError) {
    return exception.path === '_id'
      ? { status: HttpStatus.NOT_FOUND, message: 'Not found' }
      : { status: HttpStatus.BAD_REQUEST, message: `Invalid ${exception.path}` };
  }
  if (exception instanceof MongooseError.ValidationError) {
    return {
      status: HttpStatus.BAD_REQUEST,
      message: Object.values(exception.errors).map((e) => e.message),
    };
  }
  if (exception instanceof Error && exception.name === 'BSONError') {
    return { status: HttpStatus.BAD_REQUEST, message: 'Invalid id' };
  }
  const duplicate = exception as { code?: number; keyValue?: object };
  if (exception instanceof Error && duplicate.code === 11000) {
    const fields = Object.keys(duplicate.keyValue ?? {}).join(', ');
    return {
      status: HttpStatus.CONFLICT,
      message: fields
        ? `A record with this ${fields} already exists`
        : 'This record already exists',
    };
  }
  return null;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const isHttpException = exception instanceof HttpException;
    const dataError = isHttpException ? null : dataLayerError(exception);
    if (dataError) {
      // The mapped message, not the driver's: a duplicate-key message carries the value (e.g. an email).
      this.logger.warn(
        `${request.method} ${request.path} → ${dataError.status} ${
          exception instanceof Error ? exception.name : 'Error'
        }: ${([] as string[]).concat(dataError.message).join('; ')}`,
      );
      response.status(dataError.status).json({
        statusCode: dataError.status,
        path: request.url,
        timestamp: new Date().toISOString(),
        message: dataError.message,
      });
      return;
    }
    const status = isHttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionResponse = isHttpException ? exception.getResponse() : null;
    const message = isHttpException
      ? typeof exceptionResponse === 'string'
        ? exceptionResponse
        : ((exceptionResponse as { message?: string | string[] })?.message ??
          exception.message)
      : 'Internal server error';

    if (!isHttpException) {
      this.logger.error(
        exception instanceof Error ? exception.stack : exception,
      );
    }

    response.status(status).json({
      statusCode: status,
      path: request.url,
      timestamp: new Date().toISOString(),
      message,
    });
  }
}
