import {
  IsDateString,
  IsDefined,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import { BookingType } from "../entities/booking.entity";

function validateAppointmentField(booking: CreateBookingDto, value: unknown) {
  return booking.type !== BookingType.INQUIRY || value != null;
}

export class CreateBookingDto {
  @IsUUID()
  freelancerId: string;

  @IsOptional()
  @IsEnum(BookingType)
  type?: BookingType;

  @ValidateIf(validateAppointmentField)
  @IsDefined()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: "date must be in YYYY-MM-DD format",
  })
  @IsDateString({ strict: true })
  date?: string;

  @ValidateIf(validateAppointmentField)
  @IsDefined()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: "time must be in HH:MM format",
  })
  time?: string;

  // Required for appointments; used to price the booking.
  @ValidateIf(validateAppointmentField)
  @IsDefined()
  @IsInt()
  @Min(1)
  @Max(12)
  hours?: number;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
