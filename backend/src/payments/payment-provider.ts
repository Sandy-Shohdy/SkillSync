import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';

export enum TestPaymentOutcome {
  SUCCESS = 'success',
  DECLINED = 'declined',
  INSUFFICIENT_FUNDS = 'insufficient_funds',
}

@Injectable()
export class MockPaymentProvider {
  readonly name = 'mock';

  simulateCharge(outcome: TestPaymentOutcome) {
    switch (outcome) {
      case TestPaymentOutcome.SUCCESS:
        return { reference: `mock_ch_${randomUUID()}`, last4: '4242' };
      case TestPaymentOutcome.DECLINED:
        throw new HttpException('Simulated payment declined', HttpStatus.PAYMENT_REQUIRED);
      case TestPaymentOutcome.INSUFFICIENT_FUNDS:
        throw new HttpException('Simulated insufficient funds', HttpStatus.PAYMENT_REQUIRED);
    }
  }
}
