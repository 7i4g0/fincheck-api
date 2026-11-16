import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsString,
  NotEquals,
  ValidateNested,
} from 'class-validator';

export class MatchInvoiceItemDto {
  @IsString()
  @IsNotEmpty({ message: 'O nome é obrigatório' })
  name: string;

  /** Estornos e créditos vêm negativos na fatura, então só zero é inválido */
  @IsNumber()
  @NotEquals(0, { message: 'O valor não pode ser zero' })
  value: number;

  @IsDateString()
  @IsNotEmpty({ message: 'A data é obrigatória' })
  date: string;
}

export class MatchInvoiceTransactionsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MatchInvoiceItemDto)
  transactions: MatchInvoiceItemDto[];
}
