import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, LessThanOrEqual, Repository } from 'typeorm';
import { Payment, PaymentStatus } from './entities/payment.entity';
import {
  Booking,
  BookingStatus,
  BookingType,
} from '../bookings/entities/booking.entity';
import { PayBookingDto } from './dto/pay-booking.dto';
import { DisputePaymentDto } from './dto/dispute-payment.dto';
import { MockPaymentProvider } from './payment-provider';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/entities/notification.entity';

export const CURRENCY = 'SEK';

export function toPaymentSummary(payment: Payment | null | undefined) {
  if (!payment) return null;
  return {
    id: payment.id,
    status: payment.status,
    amount: payment.amount,
    platformFee: payment.platformFee,
    freelancerAmount: payment.freelancerAmount,
    currency: payment.currency,
    cardLast4: payment.cardLast4,
    createdAt: payment.createdAt,
    autoReleaseAt: payment.autoReleaseAt ?? null,
    disputedAt: payment.disputedAt ?? null,
    disputeReason: payment.disputeReason ?? null,
    releasedAt: payment.releasedAt ?? null,
    refundedAt: payment.refundedAt ?? null,
  };
}

function formatAmount(minor: number) {
  return `${(minor / 100).toLocaleString('sv-SE')} ${CURRENCY}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Payments still waiting on the customer, i.e. not yet released or refunded.
const OPEN_STATUSES = [PaymentStatus.HELD, PaymentStatus.DISPUTED];

function readDays(config: ConfigService, key: string, fallback: number) {
  const value = Number(config.get(key, fallback));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

@Injectable()
export class PaymentsService {
  private readonly feePercent: number;
  private readonly reviewDays: number;
  private readonly disputeDays: number;

  constructor(
    @InjectRepository(Payment)
    private readonly paymentsRepository: Repository<Payment>,
    @InjectRepository(Booking)
    private readonly bookingsRepository: Repository<Booking>,
    private readonly provider: MockPaymentProvider,
    private readonly notificationsService: NotificationsService,
    config: ConfigService,
  ) {
    const fee = Number(config.get('PLATFORM_FEE_PERCENT', 10));
    this.feePercent = Number.isFinite(fee) && fee >= 0 && fee < 100 ? fee : 10;
    this.reviewDays = readDays(config, 'PAYMENT_REVIEW_DAYS', 3);
    this.disputeDays = readDays(config, 'PAYMENT_DISPUTE_DAYS', 14);
  }

  findForBooking(bookingId: string) {
    return this.paymentsRepository.findOne({ where: { bookingId } });
  }

  async pay(customerId: string, bookingId: string, dto: PayBookingDto) {
    return this.withLockedBooking(bookingId, async (booking, manager) => {
      if (booking.customerId !== customerId) {
        throw new ForbiddenException('This booking does not belong to you');
      }
      if (booking.type !== BookingType.APPOINTMENT || !booking.amount) {
        throw new BadRequestException('This booking has no price to pay');
      }
      if (booking.status !== BookingStatus.ACCEPTED) {
        throw new BadRequestException(
          'You can pay once the freelancer has accepted the booking',
        );
      }
      if (booking.payment) {
        throw new ConflictException('This booking has already been paid');
      }

      const { amount } = booking;
      const platformFee = Math.round((amount * this.feePercent) / 100);
      const charge = this.provider.simulateCharge(dto.outcome);
      const repository = manager.getRepository(Payment);
      const payment = await repository.save(repository.create({
        bookingId: booking.id,
        customerId,
        freelancerId: booking.freelancerId,
        amount,
        platformFee,
        freelancerAmount: amount - platformFee,
        currency: CURRENCY,
        status: PaymentStatus.HELD,
        provider: this.provider.name,
        providerReference: charge.reference,
        cardLast4: charge.last4,
      }));

      await this.notificationsService.create(
        booking.freelancerId,
        NotificationType.PAYMENT_RECEIVED,
        `${booking.customer.fullName} made a test payment of ${formatAmount(amount)} for their booking.`,
        booking.id,
        manager,
      );
      return toPaymentSummary(payment);
    });
  }

  async release(customerId: string, bookingId: string) {
    return this.withLockedBooking(bookingId, async (booking, manager) => {
      if (booking.customerId !== customerId) {
        throw new ForbiddenException('This booking does not belong to you');
      }
      const payment = booking.payment;
      if (booking.status !== BookingStatus.ACCEPTED || !payment || !OPEN_STATUSES.includes(payment.status)) {
        throw new BadRequestException('There is no held payment to release');
      }

      const released = await this.settleRelease(payment, manager);
      await this.notificationsService.create(
        booking.freelancerId,
        NotificationType.PAYMENT_RELEASED,
        `${booking.customer.fullName} released a test payment of ${formatAmount(payment.freelancerAmount)} to you`,
        booking.id,
        manager,
      );
      return toPaymentSummary(released);
    });
  }

  // Starts the customer's review window once the freelancer marks the job done.
  async startReviewPeriod(bookingId: string, manager: EntityManager): Promise<Date> {
    const autoReleaseAt = new Date(Date.now() + this.reviewDays * DAY_MS);
    const result = await manager.getRepository(Payment).update(
      { bookingId, status: PaymentStatus.HELD, provider: this.provider.name },
      { autoReleaseAt },
    );
    if (!result.affected) {
      throw new BadRequestException(
        'The customer has to pay before the job can be marked as done',
      );
    }
    return autoReleaseAt;
  }

  async dispute(customerId: string, bookingId: string, dto: DisputePaymentDto) {
    await this.releaseOverdue({ customerId });
    return this.withLockedBooking(bookingId, async (booking, manager) => {
      if (booking.customerId !== customerId) {
        throw new ForbiddenException('This booking does not belong to you');
      }
      const payment = booking.payment;
      if (!payment || payment.status !== PaymentStatus.HELD) {
        throw new BadRequestException(
          payment?.status === PaymentStatus.DISPUTED
            ? 'You have already reported a problem with this booking'
            : 'There is no held payment to dispute',
        );
      }
      if (!booking.workCompletedAt) {
        throw new BadRequestException(
          'The job is not marked as done yet. You can cancel the booking for a refund instead.',
        );
      }

      const autoReleaseAt = new Date(Date.now() + this.disputeDays * DAY_MS);
      const disputeReason = dto.reason.trim();
      const disputed = await this.updateMockPayment(payment, {
        status: PaymentStatus.DISPUTED,
        disputedAt: new Date(),
        disputeReason,
        autoReleaseAt,
      }, manager);

      await this.notificationsService.create(
        booking.freelancerId,
        NotificationType.PAYMENT_DISPUTED,
        `${booking.customer.fullName} reported a problem: "${disputeReason}". Sort it out with them or refund the test payment. Otherwise it is released on ${autoReleaseAt.toLocaleDateString('sv-SE')}.`,
        booking.id,
        manager,
      );
      return toPaymentSummary(disputed);
    });
  }

  // Freelancer refunds the test payment, e.g. to settle a reported problem.
  async refundByFreelancer(freelancerId: string, bookingId: string) {
    return this.withLockedBooking(bookingId, async (booking, manager) => {
      if (booking.freelancerId !== freelancerId) {
        throw new ForbiddenException('This booking does not belong to you');
      }
      const payment = booking.payment;
      if (booking.status !== BookingStatus.ACCEPTED || !payment || !OPEN_STATUSES.includes(payment.status)) {
        throw new BadRequestException('There is no held payment to refund');
      }

      const refunded = await this.refundPayment(payment, manager);
      await manager.getRepository(Booking).update(
        { id: booking.id },
        { status: BookingStatus.CANCELLED },
      );
      await this.notificationsService.create(
        booking.customerId,
        NotificationType.PAYMENT_REFUNDED,
        `${booking.freelancer.fullName} refunded your test payment of ${formatAmount(payment.amount)}`,
        booking.id,
        manager,
      );
      return toPaymentSummary(refunded);
    });
  }

  // Caller already holds the booking row lock.
  async refundIfHeld(bookingId: string, manager: EntityManager): Promise<boolean> {
    const payment = await manager.getRepository(Payment).findOne({ where: { bookingId } });
    if (!payment || payment.status !== PaymentStatus.HELD) return false;
    await this.refundPayment(payment, manager);
    return true;
  }

  /**
   * Releases payments whose review or dispute window has passed. Called on
   * reads (the API is serverless, so there is no background timer) and by
   * the cron endpoint.
   */
  async releaseOverdue(
    scope: { freelancerId?: string; customerId?: string } = {},
  ): Promise<number> {
    const now = new Date();
    const overdue = await this.paymentsRepository.find({
      where: {
        ...scope,
        status: In(OPEN_STATUSES),
        autoReleaseAt: LessThanOrEqual(now),
        provider: this.provider.name,
      },
      select: { bookingId: true },
    });

    let released = 0;
    for (const candidate of overdue) {
      const changed = await this.withLockedBooking(candidate.bookingId, async (booking, manager) => {
        const payment = booking.payment;
        if (
          booking.status !== BookingStatus.ACCEPTED ||
          !payment ||
          !OPEN_STATUSES.includes(payment.status) ||
          !payment.autoReleaseAt ||
          payment.autoReleaseAt > now
        ) return false;

        await this.settleRelease(payment, manager);
        const amount = formatAmount(payment.freelancerAmount);
        await this.notificationsService.create(
          payment.freelancerId,
          NotificationType.PAYMENT_RELEASED,
          `A test payment of ${amount} from ${booking.customer.fullName} was released to you automatically`,
          booking.id,
          manager,
        );
        await this.notificationsService.create(
          payment.customerId,
          NotificationType.PAYMENT_RELEASED,
          `Your test payment of ${formatAmount(payment.amount)} was released to the freelancer automatically`,
          booking.id,
          manager,
        );
        return true;
      });
      if (changed) released++;
    }
    return released;
  }

  private async settleRelease(payment: Payment, manager: EntityManager) {
    const released = await this.updateMockPayment(
      payment,
      { status: PaymentStatus.RELEASED, releasedAt: new Date() },
      manager,
    );
    await manager.getRepository(Booking).update(
      { id: payment.bookingId },
      { status: BookingStatus.COMPLETED },
    );
    return released;
  }

  private refundPayment(payment: Payment, manager: EntityManager) {
    return this.updateMockPayment(
      payment,
      { status: PaymentStatus.REFUNDED, refundedAt: new Date() },
      manager,
    );
  }

  private async updateMockPayment(
    payment: Payment,
    changes: Partial<Payment>,
    manager: EntityManager,
  ) {
    if (payment.provider !== this.provider.name) {
      throw new ConflictException('Only test payments can be updated');
    }
    await manager.getRepository(Payment).update({ id: payment.id }, changes);
    return { ...payment, ...changes };
  }

  private withLockedBooking<T>(
    bookingId: string,
    work: (booking: Booking, manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.bookingsRepository.manager.transaction(async (manager) => {
      // Take the booking lock before touching payments, like cancellation and completion.
      const repository = manager.getRepository(Booking);
      const locked = await repository.findOne({
        where: { id: bookingId },
        select: { id: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) throw new NotFoundException('Booking not found');
      const booking = await repository.findOneOrFail({
        where: { id: bookingId },
        relations: ['customer', 'freelancer', 'payment'],
      });
      return work(booking, manager);
    });
  }

  async earnings(freelancerId: string) {
    await this.releaseOverdue({ freelancerId });
    const payments = await this.paymentsRepository.find({
      where: { freelancerId },
      relations: ['booking', 'booking.customer'],
      order: { createdAt: 'DESC' },
    });

    const sum = (...statuses: PaymentStatus[]) =>
      payments
        .filter((p) => statuses.includes(p.status))
        .reduce((total, p) => total + p.freelancerAmount, 0);

    return {
      currency: CURRENCY,
      feePercent: this.feePercent,
      held: sum(...OPEN_STATUSES),
      released: sum(PaymentStatus.RELEASED),
      payments: payments.map((payment) => ({
        ...toPaymentSummary(payment)!,
        bookingId: payment.bookingId,
        bookingDate: payment.booking.date ?? null,
        bookingTime: payment.booking.time ?? null,
        hours: payment.booking.hours ?? null,
        customerName: payment.booking.customer.fullName,
      })),
    };
  }
}
