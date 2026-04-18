resource "aws_cloudwatch_log_group" "svc" {
  name              = "/med-router/${var.env}/api"
  retention_in_days = 30
}

resource "aws_ecs_cluster" "main" {
  name = "med-router-${var.env}"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_ecs_task_definition" "api" {
  family                   = "med-router-${var.env}-api"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "512"
  memory                   = "1024"
  execution_role_arn       = aws_iam_role.task_execution.arn
  task_role_arn            = aws_iam_role.task.arn

  container_definitions = jsonencode([
    {
      name      = "api"
      image     = var.service_image
      essential = true
      portMappings = [{ containerPort = 8080, protocol = "tcp" }]

      environment = [
        { name = "NODE_ENV",        value = "production" },
        { name = "PORT",            value = "8080" },
        { name = "AWS_REGION",      value = var.aws_region },
        { name = "KMS_KEY_ID",      value = aws_kms_key.rds.key_id },
        { name = "PG_POOL_MIN",     value = "2" },
        { name = "PG_POOL_MAX",     value = "10" },
        { name = "RATE_LIMIT_MAX",  value = "120" },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.svc.name
          awslogs-region        = var.aws_region
          awslogs-stream-prefix = "api"
        }
      }

      healthCheck = {
        command     = ["CMD-SHELL", "wget -qO- http://localhost:8080/healthz || exit 1"]
        interval    = 10
        timeout     = 3
        retries     = 3
        startPeriod = 10
      }
    }
  ])
}

resource "aws_ecs_service" "api" {
  name            = "med-router-${var.env}-api"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.api.arn
  desired_count   = var.service_desired_count
  launch_type     = "FARGATE"

  deployment_maximum_percent         = 200
  deployment_minimum_healthy_percent = 100

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.service.id]
    assign_public_ip = false
  }

  lifecycle {
    ignore_changes = [task_definition]
  }
}

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "med-router-${var.env}-api-5xx"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  metric_name         = "HTTPCode_Target_5XX_Count"
  namespace           = "AWS/ApplicationELB"
  period              = 60
  statistic           = "Sum"
  threshold           = 5
  treat_missing_data  = "notBreaching"
  alarm_description   = "5xx rate elevated on med-router API"
}

resource "aws_cloudwatch_metric_alarm" "api_latency" {
  alarm_name          = "med-router-${var.env}-api-latency"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "TargetResponseTime"
  namespace           = "AWS/ApplicationELB"
  period              = 60
  extended_statistic  = "p99"
  threshold           = 0.3
  treat_missing_data  = "notBreaching"
  alarm_description   = "p99 response time above 300ms for 3 consecutive minutes"
}
