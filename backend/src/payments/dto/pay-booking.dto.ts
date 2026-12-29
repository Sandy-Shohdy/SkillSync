import { IsEnum } from 'class-validator';
import { TestPaymentOutcome } from '../payment-provider';

export class PayBookingDto {
  @IsEnum(TestPaymentOutcome)
  outcome: TestPaymentOutcome;
}
