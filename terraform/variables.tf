variable "aws_region" {
  description = "AWS region to deploy into."
  type        = string
  default     = "us-west-2"
}

variable "env" {
  description = "Environment name used in tags and resource prefixes."
  type        = string
  default     = "dev"
}

variable "vpc_cidr" {
  description = "CIDR block for the service VPC."
  type        = string
  default     = "10.42.0.0/16"
}

variable "az_count" {
  description = "Number of availability zones to spread subnets across."
  type        = number
  default     = 2
}

variable "db_name" {
  description = "Database name for the RDS instance."
  type        = string
  default     = "medrouter"
}

variable "db_username" {
  description = "Master username for RDS."
  type        = string
  default     = "medrouter"
}

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.medium"
}

variable "service_image" {
  description = "Container image URI for the API service."
  type        = string
  default     = "ghcr.io/the-christopher-robin/med-router:dev"
}

variable "service_desired_count" {
  description = "Desired task count for the ECS service."
  type        = number
  default     = 2
}
